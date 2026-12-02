import { lobbyResponse } from './base/lobby'
import { claimedWhen, setupStateResponse } from './base/setup-state'
import { firstContent } from './first-run'
import { operatorAuth, runtimeBindings, type Bindings } from './auth.server'
import { identity } from './identity'

// Claiming the owner and confirming their first-run review are separate steps.
// The public Lobby reads the durable claim, as the installed-home contract requires.
const ownerClaimed = claimedWhen('SELECT 1 FROM oa_bootstrap WHERE singleton = 1')

export async function installedHomeResponse(request: Request, bindings: Bindings): Promise<Response | null> {
  const env = runtimeBindings(bindings)
  const state = await setupStateResponse(request, env, ownerClaimed)
  if (state) return state
  let signedIn = false
  const lobby = await lobbyResponse(request, env, identity, ownerClaimed, async (target) => {
    signedIn = Boolean(await operatorAuth(env).getSession(target))
    return signedIn
  })
  if (!firstContent || env.RER_DEMO === '1' || signedIn || !lobby?.body || !lobby.ok) return lobby
  return new HTMLRewriter()
    .on('html[data-state="claimed"] .line', {
      element(line) {
        line.setInnerContent('Staff can sign in to check shifts, share availability and clock in.')
      },
    })
    .transform(lobby)
}
