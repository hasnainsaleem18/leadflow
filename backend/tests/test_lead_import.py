"""CSV lead import, run against the in-memory fake and (when configured) Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

from typing import Any
from uuid import UUID

import pytest

from app.imports import (
    MAX_IMPORT_ROWS,
    MAX_REPORTED_ISSUES,
    CsvFileError,
    parse_csv,
)
from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_lead_capture import live, submit

HEADER = "name,email,phone,company,message\n"


def upload(
    api: Api,
    user: UUID | None,
    business: UUID,
    body: str | bytes,
    query: str = "",
    content_type: str = "text/csv",
) -> Any:
    data = body.encode() if isinstance(body, str) else body
    path = f"/businesses/{business}/leads/import{query}"
    if user is None:
        return api.client.post(path, content=data, headers={"Content-Type": content_type})
    return api.call(user, "POST", path, content=data, headers={"Content-Type": content_type})


def setup(api: Api) -> tuple[UUID, UUID]:
    owner = api.user()
    return owner, api.create(owner)


def names(api: Api, business: UUID) -> list[str]:
    return [row["name"] for row in api.leads(business)]


# --- The happy path ---


def test_a_member_imports_leads_and_gets_a_report(api: Api) -> None:
    owner, business = setup(api)
    csv_text = (
        HEADER
        + "Sam Rivera,Sam@Example.com,+44 20 7946 0958,Rivera Ltd,Need a quote\n"
        + "Ada Lovelace,ada@example.com,,,\n"
    )
    response = upload(api, owner, business, csv_text)
    assert response.status_code == 200
    assert response.json() == {
        "dry_run": False,
        "saved": True,
        "total_rows": 2,
        "valid_rows": 2,
        "error_rows": 0,
        "imported": 2,
        "duplicates": 0,
        "errors": [],
        "errors_truncated": False,
        "ignored_columns": [],
    }
    sam, ada = api.leads(business)
    assert (sam["name"], sam["email"], sam["company"]) == (
        "Sam Rivera",
        "sam@example.com",
        "Rivera Ltd",
    )
    assert sam["source"] == "import" and sam["stage"] == "new"
    assert ada["phone"] is None and ada["company"] is None and ada["message"] is None


def test_imported_leads_appear_in_the_list_with_source_import(api: Api) -> None:
    owner, business = setup(api)
    upload(api, owner, business, HEADER + "Sam,sam@example.com,,,\n")
    listed = api.call(owner, "GET", f"/businesses/{business}/leads?source=import").json()
    assert [lead["name"] for lead in listed["items"]] == ["Sam"]


def test_headers_are_recognised_by_common_spellings_and_case(api: Api) -> None:
    owner, business = setup(api)
    csv_text = (
        "  FULL NAME ,E-mail,Phone Number,Organisation,Notes\n"
        "Sam,sam@example.com,555 0100,Acme,Hi\n"
    )
    assert upload(api, owner, business, csv_text).json()["imported"] == 1
    (row,) = api.leads(business)
    assert (row["company"], row["message"], row["phone"]) == ("Acme", "Hi", "555 0100")


def test_bom_crlf_semicolons_and_tabs_are_accepted(api: Api) -> None:
    owner, business = setup(api)
    assert (
        upload(api, owner, business, "\ufeffname;email\r\nAda;ada@example.com\r\n").status_code
        == 200
    )
    assert upload(api, owner, business, "name\temail\nBob\tbob@example.com\n").status_code == 200
    assert names(api, business) == ["Ada", "Bob"]


def test_quoted_values_can_hold_commas_quotes_and_line_breaks(api: Api) -> None:
    owner, business = setup(api)
    csv_text = (
        'name,email,message\n"Rivera, Sam",sam@example.com,"Line one\nsaid ""hi"""\n'
        "Ada,ada@example.com,\n"
    )
    response = upload(api, owner, business, csv_text)
    assert response.json()["imported"] == 2
    sam, ada = api.leads(business)
    assert sam["name"] == "Rivera, Sam"
    assert sam["message"] == 'Line one\nsaid "hi"'
    # A quoted line break is one spreadsheet row, so it does not shift later row numbers.
    multi = 'name,email,message\nA,a@example.com,"one\ntwo"\nC,nope,\n'
    bad = upload(api, owner, business, multi, "?dry_run=true")
    assert [(e["row"], e["field"]) for e in bad.json()["errors"]] == [(3, "email")]
    # A name is one line: a line break there is reported, not stored.
    name = upload(api, owner, business, 'name,email\n"A\nB",a@example.com\n', "?dry_run=true")
    assert [(e["row"], e["field"]) for e in name.json()["errors"]] == [(2, "name")]
    assert ada["name"] == "Ada"


def test_blank_lines_are_skipped_but_rows_keep_their_spreadsheet_numbers(api: Api) -> None:
    owner, business = setup(api)
    report = upload(
        api, owner, business, "name,email\n\nAda,ada@example.com\n,,\nBob,nope\n", "?dry_run=true"
    ).json()
    assert report["total_rows"] == 2
    assert [(e["row"], e["field"]) for e in report["errors"]] == [(5, "email")]


def test_unknown_columns_are_ignored_and_listed(api: Api) -> None:
    owner, business = setup(api)
    report = upload(
        api, owner, business, "name,email,Favourite colour,Budget\nAda,ada@example.com,red,9\n"
    ).json()
    assert report["ignored_columns"] == ["Favourite colour", "Budget"]
    assert report["imported"] == 1


def test_spreadsheet_formulas_are_stored_as_plain_text(api: Api) -> None:
    owner, business = setup(api)
    upload(
        api, owner, business, 'name,email,message\n=HYPERLINK("http://x"),a@example.com,@SUM(1)\n'
    )
    (row,) = api.leads(business)
    assert row["name"] == '=HYPERLINK("http://x")' and row["message"] == "@SUM(1)"


# --- Validation and the per-row report ---


BAD_FILE = (
    HEADER
    + "Ada,ada@example.com,,,\n"  # 2: fine
    + ",bob@example.com,,,\n"  # 3: no name
    + "Cy,not-an-email,,,\n"  # 4: bad email
    + "Di,,,,\n"  # 5: nothing to reach them by
    + "Ed,ed@example.com,abc,,\n"  # 6: bad phone
    + f"{'x' * 201},x@example.com,,,\n"  # 7: name too long
    + "Flo,flo@example.com,,,\x07bell\n"  # 8: control character
)


def report_of(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def test_every_bad_row_is_reported_by_row_and_field(api: Api) -> None:
    owner, business = setup(api)
    report = report_of(upload(api, owner, business, BAD_FILE))
    found = [(e["row"], e["field"]) for e in report["errors"]]
    assert found == [
        (3, "name"),
        (4, "email"),
        (5, "email"),
        (6, "phone"),
        (7, "name"),
        (8, "message"),
    ]
    assert report["total_rows"] == 7 and report["valid_rows"] == 1 and report["error_rows"] == 6
    assert {e["message"] for e in report["errors"] if e["row"] == 5} == {
        "Give an email address or a phone number."
    }


def test_the_report_never_repeats_values_from_the_file(api: Api) -> None:
    owner, business = setup(api)
    secret = "private.person.9x@example"
    csv_text = f"name,email,phone\nHidden Name Zed,{secret},zzz-not-a-phone\n"
    response = upload(api, owner, business, csv_text)
    assert "Hidden Name Zed" not in response.text
    assert secret not in response.text and "zzz-not-a-phone" not in response.text


def test_by_default_one_bad_row_saves_nothing(api: Api) -> None:
    owner, business = setup(api)
    report = report_of(upload(api, owner, business, BAD_FILE))
    assert report["saved"] is False and report["imported"] == 0
    assert api.leads(business) == []
    # So the corrected file can be sent again without creating repeats.
    fixed = upload(api, owner, business, HEADER + "Ada,ada@example.com,,,\n")
    assert fixed.json()["imported"] == 1 and names(api, business) == ["Ada"]


def test_on_error_skip_saves_the_valid_rows_and_reports_the_rest(api: Api) -> None:
    owner, business = setup(api)
    report = report_of(upload(api, owner, business, BAD_FILE, "?on_error=skip"))
    assert report["saved"] is True and report["imported"] == 1 and report["error_rows"] == 6
    assert names(api, business) == ["Ada"]


def test_a_dry_run_reports_without_saving(api: Api) -> None:
    owner, business = setup(api)
    good = report_of(
        upload(api, owner, business, HEADER + "Ada,ada@example.com,,,\n", "?dry_run=true")
    )
    assert good["dry_run"] is True and good["saved"] is False
    assert (good["valid_rows"], good["imported"]) == (1, 0)
    bad = report_of(upload(api, owner, business, BAD_FILE, "?dry_run=true&on_error=skip"))
    assert bad["imported"] == 0 and bad["error_rows"] == 6
    assert api.leads(business) == []


def test_only_the_first_hundred_problems_are_listed(api: Api) -> None:
    owner, business = setup(api)
    rows = "".join(f"P{i},bad\n" for i in range(MAX_REPORTED_ISSUES + 20))
    report = report_of(upload(api, owner, business, "name,email\n" + rows, "?dry_run=true"))
    assert len(report["errors"]) == MAX_REPORTED_ISSUES and report["errors_truncated"] is True
    assert report["error_rows"] == MAX_REPORTED_ISSUES + 20


def test_a_row_with_extra_values_is_an_error(api: Api) -> None:
    owner, business = setup(api)
    report = report_of(
        upload(api, owner, business, "name,email\nAda,ada@example.com,surprise\n", "?dry_run=true")
    )
    assert [(e["row"], e["field"]) for e in report["errors"]] == [(2, "row")]
    # Trailing empty cells (a spreadsheet's habit) are harmless.
    assert (
        report_of(upload(api, owner, business, "name,email\nAda,ada@example.com,,,\n"))["imported"]
        == 1
    )


# --- Repeats ---


def test_repeats_inside_the_file_and_of_existing_leads_are_linked(api: Api) -> None:
    owner, business, key = live(api)
    assert submit(api, key, {"name": "Sam", "email": "sam@example.com"}).status_code == 201
    csv_text = (
        HEADER
        + "Sam again,SAM@example.com,,,\n"  # same email as the form lead
        + "Ann,ann@example.com,555 0100,,\n"
        + "Ann twice,,555.0100,,\n"  # same phone digits as the row above
        + "Fresh,fresh@example.com,,,\n"
    )
    report = report_of(upload(api, owner, business, csv_text))
    assert (report["imported"], report["duplicates"]) == (4, 2)
    by_name = {row["name"]: row for row in api.leads(business)}
    assert by_name["Sam again"]["duplicate_of"] == by_name["Sam"]["id"]
    assert by_name["Ann twice"]["duplicate_of"] == by_name["Ann"]["id"]
    assert by_name["Fresh"]["duplicate_of"] is None and by_name["Ann"]["duplicate_of"] is None


def test_another_businesss_leads_are_never_matched_as_repeats(api: Api) -> None:
    owner, business = setup(api)
    other_owner = api.user()
    other = api.create(other_owner, "Globex")
    upload(api, other_owner, other, HEADER + "Sam,sam@example.com,,,\n")
    report = report_of(upload(api, owner, business, HEADER + "Sam,sam@example.com,,,\n"))
    assert report["duplicates"] == 0 and api.leads(business)[0]["duplicate_of"] is None


# --- Who may import, and where ---


def test_signing_in_is_required(api: Api) -> None:
    _, business = setup(api)
    assert upload(api, None, business, HEADER + "Ada,ada@example.com,,,\n").status_code == 401
    assert api.leads(business) == []


def test_a_member_may_import_but_an_outsider_gets_a_404(api: Api) -> None:
    owner, business = setup(api)
    member = api.add_member(business)
    assert upload(api, member, business, HEADER + "Ada,ada@example.com,,,\n").status_code == 200
    outsider = api.user()
    for query in ("", "?dry_run=true", "?on_error=skip"):
        response = upload(api, outsider, business, HEADER + "Eve,eve@example.com,,,\n", query)
        assert response.status_code == 404
    # Even a file that is itself broken does not tell an outsider anything about the business.
    assert (
        upload(api, outsider, business, "name,email\nEve,nope\n", "?dry_run=true").status_code
        == 404
    )
    assert names(api, business) == ["Ada"]


def test_a_leaked_business_id_from_another_account_imports_nothing(api: Api) -> None:
    owner, business = setup(api)
    outsider = api.user()
    mine = api.create(outsider, "Globex")
    upload(api, outsider, business, HEADER + "Eve,eve@example.com,,,\n")
    assert api.leads(business) == [] and api.leads(mine) == []


def test_an_unknown_business_is_a_404(api: Api) -> None:
    owner, _ = setup(api)
    assert upload(api, owner, UUID(int=1), HEADER + "Ada,ada@example.com,,,\n").status_code == 404


# --- Files that cannot be read ---


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ("", "csv_empty"),
        ("   \n\n", "csv_empty"),
        ("name,email\n", "csv_no_rows"),
        ("name,email\n\n\n", "csv_no_rows"),
        ("email,phone\nada@example.com,555 0100\n", "csv_columns_missing"),
        ("name,company\nAda,Acme\n", "csv_columns_missing"),
        ("name,email,E-mail\nAda,a@example.com,b@example.com\n", "csv_duplicate_column"),
        ('name,email\n"Ada,ada@example.com\n', "csv_malformed"),
        ("name,email\nAda\x00,ada@example.com\n", "csv_not_text"),
        ("name," + ",".join(f"c{i}" for i in range(120)) + "\nAda\n", "csv_too_many_columns"),
    ],
)
def test_an_unreadable_file_is_a_422_with_a_reason(api: Api, body: str, code: str) -> None:
    owner, business = setup(api)
    response = upload(api, owner, business, body)
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == code
    assert api.leads(business) == []


def test_a_file_that_is_not_utf8_is_refused_clearly(api: Api) -> None:
    owner, business = setup(api)
    latin1 = "name,email\nJosé,jose@example.com\n".encode("latin-1")
    response = upload(api, owner, business, latin1)
    assert response.status_code == 422 and response.json()["error"]["code"] == "csv_not_utf8"


def test_non_english_text_survives(api: Api) -> None:
    owner, business = setup(api)
    upload(api, owner, business, "name,email,company\nJosé Ñandú,jose@example.com,Café 東京\n")
    (row,) = api.leads(business)
    assert (row["name"], row["company"]) == ("José Ñandú", "Café 東京")


def test_too_many_rows_is_refused_whole(api: Api) -> None:
    owner, business = setup(api)
    rows = "".join(f"P{i},p{i}@example.com\n" for i in range(MAX_IMPORT_ROWS + 1))
    response = upload(api, owner, business, "name,email\n" + rows)
    assert response.status_code == 422 and response.json()["error"]["code"] == "csv_too_many_rows"
    assert api.leads(business) == []
    exactly = upload(api, owner, business, "name,email\n" + rows.rsplit("\n", 2)[0] + "\n")
    assert exactly.json()["imported"] == MAX_IMPORT_ROWS


@pytest.mark.parametrize("content_type", ["application/json", "multipart/form-data", ""])
def test_only_text_is_accepted_as_the_body_type(api: Api, content_type: str) -> None:
    owner, business = setup(api)
    response = upload(
        api, owner, business, HEADER + "Ada,ada@example.com,,,\n", content_type=content_type
    )
    assert (
        response.status_code == 415 and response.json()["error"]["code"] == "unsupported_media_type"
    )


def test_the_csv_type_may_carry_a_charset(api: Api) -> None:
    owner, business = setup(api)
    response = upload(
        api,
        owner,
        business,
        HEADER + "Ada,ada@example.com,,,\n",
        content_type="text/csv; charset=utf-8",
    )
    assert response.status_code == 200


def test_a_file_over_a_mebibyte_is_a_413_and_smaller_ones_pass_the_normal_cap(api: Api) -> None:
    owner, business = setup(api)
    filler = "x" * 4000
    big = "name,email,message\n" + "".join(f"P{i},p{i}@example.com,{filler}\n" for i in range(20))
    assert len(big) > 65_536  # over the cap every other route has
    assert upload(api, owner, business, big).json()["imported"] == 20
    huge = "name,email,message\n" + f"A,a@example.com,{'y' * 1_100_000}\n"
    response = upload(api, owner, business, huge)
    assert response.status_code == 413 and response.json()["error"]["code"] == "payload_too_large"
    # The larger cap belongs to the import alone.
    other = api.call(owner, "POST", "/businesses", json={"name": "z" * 70_000})
    assert other.status_code == 413


# --- The parser on its own ---


def test_parse_returns_validated_leads_in_file_order() -> None:
    parsed = parse_csv(b"name,email\nAda,ADA@example.com\nBob,bob@example.com\n")
    assert [(row, lead.name, lead.email) for row, lead in parsed.leads] == [
        (2, "Ada", "ada@example.com"),
        (3, "Bob", "bob@example.com"),
    ]
    assert parsed.issues == []


def test_parse_reports_an_oversize_cell_without_crashing() -> None:
    parsed = parse_csv(b"name,email,message\nAda,ada@example.com," + b"m" * 5001 + b"\n")
    assert [(i.row, i.field) for i in parsed.issues] == [(2, "message")]
    assert "5000" in parsed.issues[0].message


def test_parse_refuses_a_giant_file_before_reading_it() -> None:
    with pytest.raises(CsvFileError) as error:
        parse_csv(b"x" * 1_048_577)
    assert error.value.status == 413


def test_html_in_a_cell_is_kept_as_text_and_not_interpreted() -> None:
    parsed = parse_csv(b"name,email\n<script>alert(1)</script>,ada@example.com\n")
    assert parsed.leads[0][1].name == "<script>alert(1)</script>"
