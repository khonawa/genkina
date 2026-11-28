const GenkiSync = {
  getKey() {
    let key = localStorage.getItem('genki_sync_key');
    if (!key) {
      key = prompt('Enter your personal Genki sync key:');
      if (key) localStorage.setItem('genki_sync_key', key.trim());
    }
    return key;
  },

  async loadProgress() {
    const key = this.getKey();
    if (!key) return null;

    const res = await fetch('/api/progress', {
      headers: { 'x-sync-key': key }
    });
    if (res.status === 401) {
      localStorage.removeItem('genki_sync_key');
      alert('Wrong sync key. Reload to try again.');
      return null;
    }
    const data = await res.json();
    localStorage.setItem('genki_local_cache', JSON.stringify(data.progress));
    return data.progress;
  },

  async saveProgress(progressObj) {
    const key = this.getKey();
    if (!key) return;

    localStorage.setItem('genki_local_cache', JSON.stringify(progressObj));
    await fetch('/api/progress', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sync-key': key
      },
      body: JSON.stringify({ progress: progressObj })
    });
  }
};

// Automatically pull latest progress when a page loads
window.addEventListener('DOMContentLoaded', () => {
  GenkiSync.loadProgress();
});
