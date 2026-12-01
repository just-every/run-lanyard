const inbox = '/app/schedule#schedule-inbox';
const reminders = '/app/schedule#reminder-inbox';

self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); } catch { return; }
  if (!message || ![inbox, reminders].includes(message.href) || !/^[a-f0-9]{64}$/.test(message.id)
      || typeof message.title !== 'string' || typeof message.body !== 'string'
      || !['en', 'es'].includes(message.lang)) return;
  event.waitUntil(self.registration.showNotification(message.title, {
    body: message.body,
    lang: message.lang,
    tag: 'lanyard-schedule-' + message.id,
    data: {href: message.href},
  }));
});

self.addEventListener('notificationclick', event => {
  if (!event.notification.tag.startsWith('lanyard-schedule-')) return;
  event.notification.close();
  const destination = event.notification.data?.href === reminders ? reminders : inbox;
  event.waitUntil(self.clients.openWindow(new URL(destination, self.location.origin).href));
});
