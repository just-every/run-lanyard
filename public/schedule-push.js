(() => {
  const panel = document.querySelector('[data-schedule-push]');
  if (!panel) return;
  const status = panel.querySelector('[data-push-status]');
  const enable = panel.querySelector('[data-push-enable]');
  const disable = panel.querySelector('[data-push-disable]');
  const show = state => {
    status.textContent = panel.dataset[state];
    enable.hidden = state === 'on' || state === 'unavailable' || state === 'blocked';
    disable.hidden = state !== 'on';
  };
  if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    show('unavailable');
    return;
  }
  const command = async (action, input = {}) => {
    const response = await fetch('/api/lanyard/command', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({name: 'schedule.push.' + action, input}),
    });
    if (!response.ok) throw new Error('Schedule push request failed');
    return response.json();
  };

  let subscription;
  const busy = value => { enable.disabled = disable.disabled = value; };
  async function setup() {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration?.active?.scriptURL === new URL('/schedule-push-worker.js', location.href).href) {
      subscription = await registration.pushManager.getSubscription();
    }
    const active = subscription && (await command('status', {endpoint: subscription.endpoint})).active;
    show(active ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'off');
  }

  enable.addEventListener('click', async () => {
    busy(true);
    try {
      const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
      if (permission !== 'granted') {
        show(permission === 'denied' ? 'blocked' : 'off');
        return;
      }
      const [, key] = await Promise.all([
        navigator.serviceWorker.register('/schedule-push-worker.js'),
        command('prepare'),
      ]);
      const encoded = key.publicKey.replaceAll('-', '+').replaceAll('_', '/');
      const publicKey = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
      const manager = (await navigator.serviceWorker.ready).pushManager;
      subscription = await manager.getSubscription();
      if (subscription) {
        await subscription.unsubscribe();
        subscription = null;
      }
      subscription = await manager.subscribe({userVisibleOnly: true, applicationServerKey: publicKey});
      const {endpoint, keys} = subscription.toJSON();
      await command('subscribe', {endpoint, p256dh: keys.p256dh, auth: keys.auth, consent: 'yes'});
      show('on');
    } catch {
      show(Notification.permission === 'denied' ? 'blocked' : 'error');
    } finally {
      busy(false);
    }
  });

  disable.addEventListener('click', async () => {
    busy(true);
    try {
      await command('unsubscribe', {endpoint: subscription.endpoint});
      // Server opt-out is already in effect if the browser cannot unsubscribe.
      if (await subscription.unsubscribe().catch(() => false)) subscription = null;
      show(Notification.permission === 'denied' ? 'blocked' : 'off');
    } catch {
      status.textContent = panel.dataset.error;
    } finally {
      busy(false);
    }
  });
  setup().catch(() => {
    show('unavailable');
    status.textContent = panel.dataset.error;
  });
})();
