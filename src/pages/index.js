document.sssInitialLoad = init().then(loaded => {
  if (new URLSearchParams(location.search).get('action') === 'presentation') {
    openPresModal();
  }
  return loaded;
});
