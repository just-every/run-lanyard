/* Responsive native-session workflows. Only clock captures have a durable outbox. */
(() => {
  const t=(source,values)=>window.LanyardStaff.t(source,values),text=(strings,...values)=>window.LanyardStaff.text(strings,...values),errorText=source=>window.LanyardStaff.error(source)
  if (!['schedule', 'time'].includes(document.querySelector('main')?.dataset.page)) return
  const connectionForms = new Set([
    'shift.confirm', 'shift.change', 'shift.cancel', 'shift.callout', 'swap.propose', 'swap.respond', 'swap.withdraw', 'swap.decide',
    'availability.save', 'pattern.save', 'pattern.decide', 'leave.request', 'leave.decide',
    'openshift.request', 'openshift.decline', 'openshift.approve', 'cover.respond', 'cover.approve',
    'time.approve', 'time.edit', 'time.approveMany', 'time.return', 'time.resubmit',
    'time.request', 'time.acknowledge', 'time.resolve', 'attendance.acknowledge',
  ])
  const focusNotice = document.querySelector('.notice[role]')
  if (focusNotice) { focusNotice.tabIndex = -1; focusNotice.focus() }
  const feedback = (form, text, review = false) => {
    let note = form.querySelector('[data-save-feedback]')
    if (!note) {
      note = document.createElement('p'); note.dataset.saveFeedback = ''; note.className = 'note'
      note.tabIndex = -1; note.setAttribute('role', 'status'); note.setAttribute('aria-live', 'polite')
      form.append(note)
    }
    note.replaceChildren(document.createTextNode(text))
    if (review) {
      const link = document.createElement('a'); link.className = 'text-link'
      link.href = new URL(form.action).searchParams.get('returnTo') || location.href
      link.textContent = t('Review current records')
      note.append(document.createTextNode(' '), link)
    }
    return note
  }
  // A phone can restore a page with the old times and a still-active button.
  // Read the same published view on return. Never replace an edit or submit a new pin.
  const week = document.querySelector('.schedule .week[data-publication]:not(.is-draft)')
  const selectedDay = () => document.querySelector('.day-picker a[aria-current]')?.href
  const warn = message => {
    if (!week?.isConnected) return
    let notice = document.querySelector('[data-schedule-update]')
    if (!notice) {
      notice = document.createElement('div')
      notice.dataset.scheduleUpdate = ''
      notice.classList.add('banner', 'warn')
      notice.setAttribute('role', 'status')
      week.closest('.schedule').prepend(notice)
    }
    const link = document.createElement('a')
    link.href = selectedDay()
    link.addEventListener('click', () => { link.href = selectedDay() })
    link.textContent = t('Review current schedule')
    notice.replaceChildren(document.createTextNode(message + ' '), link)
  }
  const checkWeek = result => {
    const fresh = result.querySelector('.schedule .week[data-publication]')
    if (!week?.isConnected || !fresh) return false
    const rows = [...week.querySelectorAll('[data-shift-line]')]
    const latest = new Map([...fresh.querySelectorAll('[data-shift-line]')].map(row => [row.dataset.shiftLine, row]))
    const same = row => week.dataset.publication === fresh.dataset.publication &&
      row.dataset.shiftVersion === latest.get(row.dataset.shiftLine)?.dataset.shiftVersion
    if (rows.length === latest.size && rows.every(same)) {
      if (!week.hasAttribute('data-outdated')) document.querySelector('[data-schedule-update]')?.remove()
      return false
    }
    const when = item => item && item.querySelector('.menu-head').textContent + ' · ' + item.querySelector('.t').textContent
    const receiptsOnly = week.dataset.publication === fresh.dataset.publication &&
      rows.length === latest.size && rows.every(row => {
        const next = latest.get(row.dataset.shiftLine)
        return same(row) || (when(row) === when(next) && next.querySelector('.shift-receipt.done'))
      })
    week.dataset.outdated = receiptsOnly ? 'receipts' : 'schedule'
    document.querySelector('.notice[role=status]')?.remove()
    const totals = result.querySelector('.week-tools .pub-state')
    if (totals) document.querySelector('.week-tools .pub-state')?.replaceWith(totals)
    warn(receiptsOnly ? t('Shift confirmations changed. The times are unchanged.')
      : t('The schedule changed. The calendar below shows the earlier version.'))
    for (const row of rows) {
      if (same(row)) continue
      const next = latest.get(row.dataset.shiftLine)
      row.querySelector('.shift-review')?.remove()
      row.classList.toggle('was-moved', when(row) !== when(next))
      const receipt = row.querySelector('.receipt-details')
      const review = document.createElement('a')
      const target = new URL(selectedDay())
      target.searchParams.set('shift', row.dataset.shiftLine)
      review.href = target.href
      review.textContent = t('Review current schedule')
      receipt.replaceChildren(review)
      const label = row.querySelector('.shift-receipt')
      if (label) {
        label.classList.remove('done')
        const status = next?.querySelector('.shift-receipt')?.textContent ?? t('Review current schedule')
        label.textContent = !next ? t('This entry was replaced or canceled.')
          : receiptsOnly ? status : text`Current schedule · ${when(next)} · ${status}`
      }
      row.querySelectorAll('[data-confirm-shift] button, .shift-edit button').forEach(button => { button.disabled = true })
    }
    return true
  }
  if (week) {
    let checking = false, left = false
    const check = async () => {
      if (checking || document.hidden || !week.isConnected) return
      checking = true
      try {
        const response = await fetch(selectedDay(), {cache:'no-store', signal:AbortSignal.timeout(10000)})
        if (!response.ok || response.redirected) throw new Error()
        const result = new DOMParser().parseFromString(await response.text(), 'text/html')
        if (!result.querySelector('.schedule .week')) throw new Error()
        checkWeek(result)
      } catch {
        warn(t('Could not refresh. These are the last loaded times.'))
      } finally { checking = false }
    }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('blur', () => { left = true })
    window.addEventListener('focus', () => { if (left) check(); left = false })
    window.addEventListener('pageshow', event => { if (event.persisted) check() })
  }
  document.addEventListener('submit', async event => {
    const form = event.target, action = new URL(form.action, location.href)
    if (event.defaultPrevented || form.method !== 'post' || action.origin !== location.origin || action.pathname !== '/app/action' || !connectionForms.has(action.searchParams.get('name'))) return
    event.preventDefault()
    document.querySelectorAll('.notice[role]').forEach(note => note.remove())
    if (form.dataset.saveState === 'pending' || form.dataset.saveState === 'unknown') return
    if (!navigator.onLine) {
      form.dataset.saveState = 'unsent'
      feedback(form, t('Offline. Not sent. Your entries stay on this page; reconnect and submit again.')).focus()
      return
    }
    const fields = new FormData(form, event.submitter)
    const body = form.enctype === 'multipart/form-data' ? fields : new URLSearchParams([...fields].map(([key, value]) => [key, String(value)]))
    const buttons = [...form.querySelectorAll('button[type=submit]')]
    form.dataset.saveState = 'pending'; form.setAttribute('aria-busy', 'true')
    buttons.forEach(button => { button.disabled = true })
    feedback(form, t('Saving. Keep this page open until the result is confirmed.'))
    let confirmed = false
    try {
      const response = await fetch(action, {method:'POST', body, credentials:'same-origin', cache:'no-store', signal:AbortSignal.timeout(15000)})
      if (response.redirected) { location.assign(response.url); return }
      if (!response.headers.get('content-type')?.includes('text/html')) {
        location.assign(action.searchParams.get('returnTo') || '/app/schedule'); return
      }
      const html = await response.text(), result = new DOMParser().parseFromString(html, 'text/html')
      const error = result.querySelector('.notice.error')
      confirmed = true
      if (error) {
        form.dataset.saveState = 'refused'
        const receipt = form.hasAttribute('data-confirm-shift')
        if ((receipt || form.closest('.shift-edit')) && checkWeek(result)) {
          confirmed = false
          const message = receipt ? t('No new confirmation was saved. Check the current shift before confirming.')
            : t('No schedule change was saved. Review the current shift before publishing.')
          const note = feedback(form, message, true)
          note.querySelector('a').textContent = t('Review current schedule')
          note.focus()
          return
        }
        feedback(form, error.textContent, true).focus()
        return
      }
      // Keep the server-rendered result, including bulk skips and current revisions.
      // No mutation is retried automatically, and nothing is copied into local storage.
      history.replaceState(null, '', action.searchParams.get('returnTo') || location.href)
      document.open(); document.write(html); document.close()
    } catch {
      form.dataset.saveState = 'unknown'
      feedback(form, t('Save not confirmed. Your entries remain here. Review current records before another attempt; this change may have reached the server.'), true).focus()
    } finally {
      if (form.isConnected) {
        form.removeAttribute('aria-busy')
        if (confirmed) { buttons.forEach(button => { button.disabled = false }); delete form.dataset.saveState }
      }
    }
  })
  document.addEventListener('click', async event => {
    const link = event.target.closest('[data-attendance-refresh]')
    if (!link) return
    event.preventDefault()
    const board = link.closest('#attendance'), note = board.querySelector('[data-attendance-status]')
    if (board.getAttribute('aria-busy') === 'true') return
    board.setAttribute('aria-busy', 'true'); note.textContent = t('Updating attendance…')
    try {
      const response = await fetch(link.href, {credentials:'same-origin', cache:'no-store', signal:AbortSignal.timeout(15000)})
      if (response.redirected) { location.assign(response.url); return }
      if (!response.ok) throw new Error(t('Attendance unavailable'))
      const result = new DOMParser().parseFromString(await response.text(), 'text/html').querySelector('#attendance')
      if (!result) { location.assign(link.href); return }
      board.replaceWith(result)
      result.querySelector('[data-attendance-status]').focus()
    } catch {
      note.textContent = t('Attendance could not be updated. The last received view is still shown. Reconnect and refresh.')
      note.focus()
    } finally { board.removeAttribute('aria-busy') }
  })
})()
