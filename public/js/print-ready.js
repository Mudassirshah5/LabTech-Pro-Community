// Wait for the local letterhead image to settle before enabling printing.
// A broken logo must not block access to the document.
async function waitForPrintLogo() {
    const logo = document.getElementById('letterhead-logo-img');
    if (!logo) return;
    try {
        await logo.decode();
    } catch {
        logo.hidden = true;
        logo.style.display = 'none';
    }
}
