# Public API: capturing leads

Two routes let a visitor's browser (or your own server) send an enquiry to a business without
signing in. Everything else in the API needs a signed-in user and is described in the interactive
docs at `/docs` when the API runs outside production.

You need the form's **public key** (`lf_` followed by 32 lowercase hexadecimal characters). Find it on
the **Form** screen. It is not a secret: it identifies the form and gives no access to any lead.
The form must be switched on. If you rotate the key, the old one stops working immediately.

Three ways to use it, simplest first:

1. **Share the link** `https://<web app>/f/<key>`.
2. **Embed the form** in your own page (below).
3. **Call the API** from your own page or server (this document).

## Embedding the hosted form

The Form screen shows both snippets with your address and key filled in.

Plain iframe (you set the height yourself):

```html
<iframe src="https://app.example.com/f/lf_0123456789abcdef0123456789abcdef"
        title="Contact us" width="100%" height="640"
        style="border:0" loading="lazy" referrerpolicy="no-referrer"></iframe>
```

Script (adds the iframe where the script is and resizes it to fit the form):

```html
<script src="https://app.example.com/embed.js"
        data-leadflow-form="lf_0123456789abcdef0123456789abcdef" async></script>
```

The script only creates an iframe that points back at the address it was loaded from, and listens
for the form's height. It reads no cookies and sends nothing anywhere. The frame is sandboxed. Only
the hosted form page may be framed; every other page of the web app refuses to be. If you rotate
the key, embedded copies show "not available" until you paste the new snippet.

## `GET /public/forms/{key}`

What to show the visitor. No body. Never cached.

```bash
curl https://api.example.com/public/forms/lf_0123456789abcdef0123456789abcdef
```

```json
{
  "business_name": "Acme Plumbing",
  "heading": "Get a quote",
  "consent": { "text": "I agree to be contacted about my enquiry.", "version": 2 }
}
```

`consent` is `null` when the business asks for none.

## `POST /public/forms/{key}/leads`

Send one enquiry. JSON body, `Content-Type: application/json`, at most 64 KiB.

| Field | Type | Rules |
| --- | --- | --- |
| `name` | string | required, 1 to 200 characters, one line |
| `email` | string | up to 254 characters; stored in lower case |
| `phone` | string | 3 to 40 characters, digits with `+ ( ) . / -` and spaces |
| `company` | string | up to 200 characters, one line |
| `message` | string | up to 5000 characters, newlines allowed |
| `consent_version` | integer | the `consent.version` the visitor agreed to; required when the form has a consent statement |
| `website` | string | **leave empty.** A hidden spam trap: if it holds text the lead is thrown away, and you still get a normal `201` |

At least one of `email` or `phone` is needed. Text is trimmed. Values must be the right JSON type
(`5` is not a name). Any other field is refused with `422` rather than ignored, so you cannot set
a lead's business, source or score.

```bash
curl -X POST https://api.example.com/public/forms/lf_0123456789abcdef0123456789abcdef/leads \
  -H 'Content-Type: application/json' \
  -d '{"name": "Sam Rivera", "email": "sam@example.com", "message": "Need a quote", "consent_version": 2}'
```

```json
{ "received": true }
```

The answer carries no lead id and is identical for a new lead, a repeat enquiry and a quietly
dropped identical resubmission, so nothing can be looked up afterwards.

### From JavaScript

```js
const res = await fetch(`${API}/public/forms/${KEY}/leads`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name, email, message }),
});
if (res.status === 201) return;                       // done
const { error } = await res.json();                   // see the table below
if (error.code === "consent_changed") { /* re-read the form, ask again */ }
if (res.status === 429) { /* wait Retry-After seconds */ }
```

Public routes accept requests from any website. Do not send cookies or credentials.

## Errors

Every error has the same shape. The `request_id` matches the `X-Request-ID` response header; quote
it when asking for help.

```json
{ "error": { "code": "validation_error", "message": "...", "request_id": "…",
             "details": [{ "field": "email", "message": "..." }] } }
```

`details` names the fields that failed and says why, but never repeats what was submitted.

| Status | `code` | Meaning |
| --- | --- | --- |
| 201 | | Received |
| 404 | `form_not_found` | Unknown, rotated or malformed key, or the form is switched off. These are deliberately indistinguishable |
| 409 | `consent_changed` | The wording changed after you read it. Read the form again and ask the visitor again |
| 413 | `payload_too_large` | Body over 64 KiB |
| 422 | `consent_required` | The form has a consent statement and `consent_version` was missing |
| 422 | `validation_error` | A field is missing, too long, the wrong type or unknown. See `details` |
| 429 | `rate_limited` | Slow down. `Retry-After` says how many seconds |

## Limits

Counted per client address, per API process:

- 10 lead submissions per 10 minutes across all forms
- 120 requests a minute to any `/public` route
- 64 KiB per request body

If you submit from your own **server**, all your visitors share that server's address and its
limit. Submit from the visitor's browser instead, or ask for the limits to be raised in the API's
settings (`backend/.env.example`).

## Repeat enquiries and consent

An enquiry with the same email or phone as an earlier lead in that business is kept and linked to
the first one. Consent text is stored on the lead exactly as the visitor saw it, with the time.
