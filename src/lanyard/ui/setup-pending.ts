import {iconHead} from '../../base/icon-head'

export function renderSetupPending():Response {
 return new Response(`<!doctype html>
<html lang="en-US" class="rer-themed">
<head>
 <meta charset="utf-8">
 <meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Setup pending · Lanyard</title>
 ${iconHead}
 <link rel="stylesheet" href="/rer-theme.css">
 <link rel="stylesheet" href="/fonts/fonts.css">
 <link rel="stylesheet" href="/app/shell.css">
</head>
<body class="lanyard-app">
 <a class="skip" href="#main">Skip to content</a>
 <header class="topbar"><a class="brand" href="/app"><img src="/brand/mark.svg" alt="" width="50" height="38"><span>Lanyard</span></a></header>
 <main id="main" tabindex="-1">
  <section class="empty" aria-labelledby="setup-pending">
   <div class="title-row"><h1 id="setup-pending">Setup pending</h1></div>
   <p>The business is still being set up by its owner.</p>
   <p>You can open the workspace here once the owner finishes setup. No action is needed from you.</p>
  </section>
 </main>
</body>
</html>`,{headers:{
  'content-type':'text/html; charset=utf-8',
  'cache-control':'no-store',
  'content-security-policy':"default-src 'self'; script-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'referrer-policy':'same-origin',
  'x-content-type-options':'nosniff'
 }})
}
