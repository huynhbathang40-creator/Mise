document.getElementById('status').textContent = 'app shell loaded';
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((e) => {
    document.getElementById('status').textContent = 'sw failed: ' + e;
  });
}
