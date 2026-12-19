export function createShowSetup({ onContinue }) {
  const dialog = document.querySelector('#new-show-dialog');
  const configStep = document.querySelector('#new-show-config-step');
  const shareStep = document.querySelector('#new-show-share-step');
  const title = document.querySelector('#new-show-dialog-title');
  const closeButton = document.querySelector('#new-show-close');
  const form = document.querySelector('#create-form');
  let createdShow = null;

  function reset() {
    createdShow = null;
    configStep.hidden = false;
    shareStep.hidden = true;
    closeButton.hidden = false;
    title.textContent = 'Set up your show';
    form.reset();
  }

  document.querySelector('#setup-new-show').addEventListener('click', () => {
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => document.querySelector('#show-name').focus());
  });
  closeButton.addEventListener('click', () => {
    if (!createdShow) dialog.close();
  });
  dialog.addEventListener('cancel', (event) => {
    if (createdShow) event.preventDefault();
  });
  dialog.addEventListener('close', reset);
  document.querySelector('#new-show-continue').addEventListener('click', () => {
    if (!createdShow) return;
    const show = createdShow;
    createdShow = null;
    dialog.close();
    onContinue(show);
  });

  return {
    complete(show) {
      createdShow = show;
      title.textContent = 'Your show is ready';
      configStep.hidden = true;
      shareStep.hidden = false;
      closeButton.hidden = true;
      document.querySelector('#new-show-qr').src = show.qr;
      document.querySelector('#new-show-room-code').textContent = show.room.id;
      const download = document.querySelector('#new-show-qr-download');
      download.href = show.qr;
      download.download = `lightsync-${show.room.id}.png`;
      const joinLink = document.querySelector('#new-show-join-link');
      joinLink.href = show.url;
      joinLink.textContent = show.url;
      if (!dialog.open) dialog.showModal();
    },
  };
}
