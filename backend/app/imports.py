"""CSV import of leads: parsing, validation and a per-row report.

A member uploads a CSV file (the request body, `Content-Type: text/csv`). Every row is checked with
the same rules as the public form, and the answer says exactly which rows and fields failed, so
the file can be fixed and uploaded again. Nothing in the report repeats a value from the file
(lead data is personal data); it names the row number, as a spreadsheet shows it (the header is
row 1), the field and what is wrong.

By default the import is all or nothing (`on_error=reject`): if any row is invalid nothing is
saved, so a corrected file can simply be uploaded again without creating duplicates. With
`on_error=skip` the valid rows are saved and the invalid ones are reported. `dry_run=true` checks
the file and saves nothing.

Columns are recognised by header name (see `COLUMN_ALIASES`); unknown columns are ignored and
listed. Column mapping by the person is a later screen. Values are stored as they are: a cell that
starts with `=`, `+`, `-` or `@` is plain text here and is neutralised when leads are exported.
"""

import csv
import io
import re
from dataclasses import dataclass, field
from typing import Annotated, Literal, Protocol
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request, Response
from pydantic import BaseModel, ValidationError
from pydantic_core import ErrorDetails

from app.auth import CurrentUser
from app.errors import error_response
from app.forms import NewLead

MAX_IMPORT_ROWS = 1000
MAX_IMPORT_BYTES = 1_048_576
MAX_REPORTED_ISSUES = 100
MAX_IGNORED_COLUMNS = 20
MAX_COLUMNS = 100

ImportField = Literal["name", "email", "phone", "company", "message"]
OnError = Literal["reject", "skip"]

# Header text (lower-cased, punctuation turned into single spaces) -> the lead field it fills.
COLUMN_ALIASES: dict[str, ImportField] = {
    **dict.fromkeys(
        ["name", "full name", "fullname", "contact", "contact name", "lead name", "customer"],
        "name",
    ),
    **dict.fromkeys(["email", "e mail", "email address", "mail", "contact email"], "email"),
    **dict.fromkeys(
        ["phone", "phone number", "telephone", "tel", "mobile", "mobile phone", "cell"], "phone"
    ),
    **dict.fromkeys(
        ["company", "company name", "organisation", "organization", "business"], "company"
    ),
    **dict.fromkeys(["message", "enquiry", "inquiry", "comments", "comment", "notes"], "message"),
}


class CsvFileError(Exception):
    """The file as a whole cannot be read, so there is no per-row report."""

    def __init__(self, code: str, message: str, status: int = 422) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


class ImportIssue(BaseModel):
    row: int  # as in a spreadsheet: the header is row 1, the first lead row 2
    field: str  # a lead field, or "row" for a problem with the row as a whole
    message: str


class ImportReport(BaseModel):
    dry_run: bool
    saved: bool  # whether anything was written
    total_rows: int  # non-blank data rows in the file
    valid_rows: int
    error_rows: int
    imported: int  # leads written; 0 for a dry run or a rejected file
    duplicates: int  # of those, how many were linked to an earlier lead with the same email/phone
    errors: list[ImportIssue]  # at most MAX_REPORTED_ISSUES, in file order
    errors_truncated: bool
    ignored_columns: list[str]  # headers that were not recognised, shortened


class ImportOutcome(BaseModel):
    imported: int
    duplicates: int


@dataclass
class ParsedCsv:
    leads: list[tuple[int, NewLead]] = field(default_factory=list)  # (row number, lead)
    issues: list[ImportIssue] = field(default_factory=list)  # every issue, not yet capped
    total_rows: int = 0
    ignored_columns: list[str] = field(default_factory=list)

    @property
    def error_rows(self) -> int:
        return len({issue.row for issue in self.issues})


def _normal(header: str) -> str:
    return re.sub(r"[\s_\-.]+", " ", header.strip().casefold()).strip()


def _delimiter(text: str) -> str:
    first = text.split("\n", 1)[0]
    counts = {d: first.count(d) for d in (",", ";", "\t")}
    best = max(counts, key=lambda d: counts[d])
    return best if counts[best] else ","


def _friendly(error: ErrorDetails) -> ImportIssue:
    loc = error["loc"]
    name = str(loc[0]) if loc else "email"  # the only whole-lead rule is "email or phone"
    kind = error["type"]
    ctx = error.get("ctx") or {}
    if kind in ("missing", "string_too_short"):
        message = "Required."
    elif kind == "string_too_long":
        message = f"Too long: at most {ctx.get('max_length')} characters."
    elif kind == "string_pattern_mismatch" and name == "email":
        message = "Not a valid email address."
    elif kind == "string_pattern_mismatch" and name == "phone":
        message = "Not a valid phone number."
    elif kind == "string_pattern_mismatch":
        message = "Contains characters that are not allowed."
    elif kind == "value_error" and not loc:
        message = "Give an email address or a phone number."
    else:
        message = "Not valid."
    return ImportIssue(row=0, field=name, message=message)


def parse_csv(raw: bytes) -> ParsedCsv:
    """Reads and validates a whole file. Raises CsvFileError if the file itself is unusable."""
    if len(raw) > MAX_IMPORT_BYTES:
        raise CsvFileError("payload_too_large", "The file is too large (1 MiB at most).", 413)
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise CsvFileError(
            "csv_not_utf8", "The file is not UTF-8 text. Save it as CSV (UTF-8) and try again."
        ) from None
    if "\x00" in text:
        raise CsvFileError("csv_not_text", "The file is not a text CSV file.")

    reader = csv.reader(io.StringIO(text, newline=""), delimiter=_delimiter(text), strict=True)
    parsed = ParsedCsv()
    columns: dict[int, ImportField] = {}
    width = 0
    row_number = 0
    try:
        for cells in reader:
            row_number += 1
            if not any(cell.strip() for cell in cells):
                continue  # blank lines are skipped, but still count as rows in the numbering
            if not columns:
                width = len(cells)
                columns = _read_header(cells, parsed)
                continue
            parsed.total_rows += 1
            if parsed.total_rows > MAX_IMPORT_ROWS:
                raise CsvFileError(
                    "csv_too_many_rows", f"Too many rows: {MAX_IMPORT_ROWS} leads at most."
                )
            _read_row(cells, row_number, width, columns, parsed)
    except csv.Error:
        raise CsvFileError(
            "csv_malformed",
            f"The file is not valid CSV near row {row_number + 1}. "
            "Check for a quote that is never closed.",
        ) from None
    if not columns:
        raise CsvFileError("csv_empty", "The file is empty.")
    if parsed.total_rows == 0:
        raise CsvFileError("csv_no_rows", "The file has a header but no leads.")
    return parsed


def _read_header(cells: list[str], parsed: ParsedCsv) -> dict[int, ImportField]:
    if len(cells) > MAX_COLUMNS:
        raise CsvFileError("csv_too_many_columns", f"Too many columns: {MAX_COLUMNS} at most.")
    columns: dict[int, ImportField] = {}
    for index, header in enumerate(cells):
        target = COLUMN_ALIASES.get(_normal(header))
        if target is None:
            if header.strip() and len(parsed.ignored_columns) < MAX_IGNORED_COLUMNS:
                parsed.ignored_columns.append(header.strip()[:60])
        elif target in columns.values():
            raise CsvFileError(
                "csv_duplicate_column", f"Two columns both mean '{target}'. Keep only one."
            )
        else:
            columns[index] = target
    present = set(columns.values())
    if "name" not in present:
        raise CsvFileError("csv_columns_missing", "The file needs a 'name' column.")
    if not present & {"email", "phone"}:
        raise CsvFileError("csv_columns_missing", "The file needs an 'email' or 'phone' column.")
    return columns


def _read_row(
    cells: list[str], row: int, width: int, columns: dict[int, ImportField], parsed: ParsedCsv
) -> None:
    if len(cells) > width and any(cell.strip() for cell in cells[width:]):
        parsed.issues.append(
            ImportIssue(
                row=row, field="row", message="Has more values than the header has columns."
            )
        )
        return
    values = {columns[i]: cells[i].strip() for i in columns if i < len(cells) and cells[i].strip()}
    try:
        parsed.leads.append((row, NewLead.model_validate(values)))
    except ValidationError as error:
        seen: set[str] = set()
        for detail in error.errors():
            issue = _friendly(detail)
            if issue.field not in seen:  # one message per field is enough to act on
                seen.add(issue.field)
                parsed.issues.append(issue.model_copy(update={"row": row}))


class ImportStore(Protocol):
    def import_leads(self, user: UUID, business: UUID, leads: list[NewLead]) -> ImportOutcome:
        """Saves the leads (source `import`) in the given order, linking repeats of an existing
        lead's email or phone to it. Raises NotFound for a non-member, even for an empty list."""
        ...


def get_import_store(request: Request) -> ImportStore:
    store: ImportStore | None = request.app.state.business_store
    if store is None:
        raise HTTPException(503, "Business data is temporarily unavailable.")
    return store


Store = Annotated[ImportStore, Depends(get_import_store)]

router = APIRouter(prefix="/businesses/{business_id}/leads", tags=["leads"])

_CSV_TYPES = {"text/csv", "text/plain", "application/csv"}


@router.post("/import", summary="Import leads from a CSV file")
async def import_leads(
    business_id: UUID,
    request: Request,
    user: CurrentUser,
    store: Store,
    dry_run: Annotated[bool, Query()] = False,
    on_error: Annotated[OnError, Query()] = "reject",
) -> ImportReport:
    """Send the file as the request body with `Content-Type: text/csv` (UTF-8, at most 1 MiB and
    1000 leads). The first row is the header. Recognised columns: `name` (required), `email`,
    `phone`, `company` and `message`, with a few common spellings such as "Full name" or
    "E-mail"; at least one of email and phone is needed, and comma, semicolon and tab separated
    files are accepted. Unknown columns are ignored and listed.

    Each row is checked as on the public form. The report lists problems by spreadsheet row and
    field and never repeats values. With `on_error=reject` (default) nothing is saved if any row
    is invalid; with `skip` the valid rows are saved. `dry_run=true` saves nothing. Repeats of an
    existing lead's email or phone are saved and linked to it, as for the form. Members only.
    """
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type not in _CSV_TYPES:
        raise CsvFileError("unsupported_media_type", "Send the file as text/csv.", 415)
    parsed = parse_csv(await request.body())
    valid = [lead for _, lead in parsed.leads]
    will_save = not dry_run and (on_error == "skip" or not parsed.issues)
    outcome = store.import_leads(user.id, business_id, valid if will_save else [])
    return ImportReport(
        dry_run=dry_run,
        saved=will_save and bool(valid),
        total_rows=parsed.total_rows,
        valid_rows=len(valid),
        error_rows=parsed.error_rows,
        imported=outcome.imported,
        duplicates=outcome.duplicates,
        errors=parsed.issues[:MAX_REPORTED_ISSUES],
        errors_truncated=len(parsed.issues) > MAX_REPORTED_ISSUES,
        ignored_columns=parsed.ignored_columns,
    )


def install_import_errors(app: FastAPI) -> None:
    async def unreadable(request: Request, exc: Exception) -> Response:
        assert isinstance(exc, CsvFileError)
        return error_response(request, exc.status, exc.code, exc.message)

    app.add_exception_handler(CsvFileError, unreadable)
