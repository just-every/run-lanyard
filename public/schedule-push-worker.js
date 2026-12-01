const inbox = '/app/schedule#schedule-inbox';

self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); } catch { return; }
  if (!message || message.href !== inbox || !/^[a-f0-9]{64}$/.test(message.id)
      || typeof message.title !== 'string' || typeof message.body !== 'string'
      || !['en', 'es'].includes(message.lang)) return;
  event.waitUntil(self.registration.showNotification(message.title, {
    body: message.body,
    lang: message.lang,
    tag: 'lanyard-schedule-' + message.id,
  }));
});

self.addEventListener('notificationclick', event => {
  if (!event.notification.tag.startsWith('lanyard-schedule-')) return;
  event.notification.close();
  event.waitUntil(self.clients.openWindow(new URL(inbox, self.location.origin).href));
});
