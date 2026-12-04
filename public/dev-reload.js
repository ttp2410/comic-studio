// Loaded independently so a syntax error in the editor can be fixed without a manual reload.
let loadedRevision;

function status() {
  const detail = { busy: false, prepare: () => true };
  window.dispatchEvent(new CustomEvent('comic-dev-reload', { detail }));
  return detail;
}

async function check() {
  try {
    const current = status();
    const response = await fetch('/api/dev-revision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Comic-Studio': '1' },
      body: JSON.stringify({ busy: current.busy })
    });
    if (response.ok) {
      const { revision } = await response.json();
      loadedRevision ??= revision;
      if (revision !== loadedRevision && !status().busy && await current.prepare() && !status().busy) {
        window.location.reload();
        return;
      }
    }
  } catch {
    // Keep the page open while the server restarts or an edit still needs saving.
  }
  setTimeout(check, 800);
}

void check();
