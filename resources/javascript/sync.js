window.GenkiSync = {
  pendingLoad: null,

  getKey() {
    let key = localStorage.getItem('genki_sync_key');
    if (!key) {
      key = (prompt('Enter your personal Genki sync key (Cancel to use local scores only):') || '').trim();
      if (key) localStorage.setItem('genki_sync_key', key);
    }
    return key;
  },

  reportError(error) {
    console.error('Genki cloud sync failed:', error);
    alert('Cloud sync failed: ' + error.message + '\nYour local scores are still saved. Reload to retry.');
  },

  mergeResults(local, remote) {
    const merged = {};
    [local || {}, remote || {}].forEach(results => {
      ['2nd', '3rd'].forEach(edition => {
        if (!results[edition]) return;
        if (!merged[edition]) merged[edition] = {};
        Object.keys(results[edition]).forEach(exercise => {
          const score = results[edition][exercise];
          if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100) {
            throw new Error('Invalid exercise score received.');
          }
          Object.defineProperty(merged[edition], exercise, {
            value: Math.max(merged[edition][exercise] || 0, score),
            enumerable: true, configurable: true, writable: true
          });
        });
      });
    });
    return merged;
  },

  async request(method, key, progress) {
    const response = await fetch('/api/progress', {
      method,
      headers: { 'Content-Type': 'application/json', 'x-sync-key': key },
      ...(method === 'POST' ? { body: JSON.stringify({ progress }) } : {})
    });
    if (response.status === 401) {
      localStorage.removeItem('genki_sync_key');
      throw new Error('Wrong sync key. Reload to enter it again.');
    }
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || 'HTTP ' + response.status);
    if (!data.progress || !data.progress.Results) throw new Error('Invalid progress response.');
    return data.progress;
  },

  applyProgress(progress) {
    const local = localStorage.Results ? JSON.parse(localStorage.Results) : {};
    const results = this.mergeResults(local, progress.Results);
    localStorage.Results = JSON.stringify(results);
    window.dispatchEvent(new Event('genki:results-updated'));
    if (window.Genki && document.getElementById('exercise-list')) {
      window.Genki.create.removeExerciseList();
      window.Genki.create.exerciseList();
    }
    return results;
  },

  loadProgress() {
    if (!this.pendingLoad) {
      this.pendingLoad = (async () => {
        const key = this.getKey();
        if (!key) return null;
        const progress = await this.request('GET', key);
        const results = this.applyProgress(progress);
        // Upload existing local scores too, even if no new quiz is completed.
        const saved = await this.request('POST', key, { Results: results });
        this.applyProgress(saved);
        return saved;
      })();
    }
    return this.pendingLoad;
  },

  async saveProgress(progress) {
    await this.loadProgress();
    const key = localStorage.getItem('genki_sync_key');
    if (!key) return;
    const saved = await this.request('POST', key, progress);
    this.applyProgress(saved);
  }
};
