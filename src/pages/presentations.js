for (const id of ['presentationSearch', 'presentationDesktopSearch']) document.getElementById(id).addEventListener('input', event => {
  presentationSearchTerm = event.target.value.trim().toLowerCase();
  document.getElementById('presentationSearch').value = event.target.value;
  document.getElementById('presentationDesktopSearch').value = event.target.value;
  renderAll(getFilteredData());
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.getElementById('presentationDetailModal').classList.contains('open')) {
    closePresentationDetail();
  }
});

document.sssInitialLoad = init();
