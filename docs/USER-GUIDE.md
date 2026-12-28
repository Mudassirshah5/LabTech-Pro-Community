# User guide

[Home](../README.md) · [Setup](GETTING-STARTED.md) · [FAQ](FAQ.md)

The following workflow is intended for learning with fictional records only. Clinical use requires independent validation.

| Screen | Purpose |
| --- | --- |
| Dashboard | Overview of visit activity, pending work and recorded collections |
| New Entry | Choose tests, register or select a patient, record billing and enter available results |
| Patients | Find patient records and view their history |
| My Entries | Search and review orders; use authorized controls for changes |
| Pending Tests | Find visits that need result entry |
| Admin | Configure tests, users, options, reports, review permissions and backup status |
| User Guide | Search the built-in operational guide |

## Try a synthetic visit

Create a demo panel from **Admin → Manage Tests**. Use invented labels and values with no clinical meaning.

1. Start **New Entry** and select the demo panel.
2. Register a fictional patient.
3. Review the price, optional discount and fictional payment amount.
4. Enter a dummy result now or finish the pending visit and enter results later.
5. Review the invoice and visit history. A final laboratory report is not a substitute for appropriate clinical verification.

## Results, payment and reports

- Clinical flags reflect configured data; they do not provide diagnoses or treatment recommendations.
- Entering a result and authorizing a final report are separate responsibilities. Standard admin sign-in does not grant clinical verification rights.
- Billing changes and corrections must use the authorized controls so historical amounts and audit records are preserved.
- Report Settings controls the print layout and laboratory branding. Printing a document does not establish clinical validity.

The full built-in guide is available at [http://localhost:3000/guide.html](http://localhost:3000/guide.html) whenever your local server is running.

## Never use real data in the preview

Do not import commercial databases, attach patient information to reports submitted for review or share screenshots containing private data. See [privacy and backups](PRIVACY-AND-BACKUPS.md).
