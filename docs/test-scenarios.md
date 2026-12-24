# Test scenarios

Every situation a namespace can be in, what someone can do from there, and what should
happen. Use it to see what the tests cover and what they don't.

- **Live**: the end-to-end tests do this in a real Argo CD, with a real downscaler stopping
  and starting real services. They are in [`ui/test/e2e`](../ui/test/e2e).
- **Not live**: no end-to-end test does this yet. The last column says if a faster test
  covers part of it. Those use a fake Argo CD, or only the code, so nothing really stops or
  starts.

29 of the 35 scenarios are live. When you add or change a test, update its row here.

## Pause

| # | Before | What happens | What should follow | Tested |
| --- | --- | --- | --- | --- |
| 1 | Running, always on | Pause it for 2 hours | Every service stops, databases included. The card says who paused it and until when. | Live |
| 2 | Running, always on | Pause it indefinitely | Every service stops, and stays stopped until someone resumes it. | Live |
| 3 | Running, inside its running hours | Pause it until it next starts (the choice already made for you) | Every service stops, then starts by itself when the running hours next begin. | Live |
| 4 | Paused for a set time | The time is up, inside its running hours | It starts by itself. | Live |
| 5 | Paused for a set time | The time is up, outside its running hours | It stays paused, now by its schedule. | Live |
| 6 | Paused for a set time | Put it back on its schedule | It starts again, as it is inside its running hours. | Live |
| 7 | Paused indefinitely | Put it back on its schedule | It starts again, as it is inside its running hours. | Live |

## Resume

| # | Before | What happens | What should follow | Tested |
| --- | --- | --- | --- | --- |
| 8 | Paused by its schedule | Resume it for 2 hours | Every service starts. It says "Running on demand" and until when. | Live |
| 9 | Paused for a set time | Resume it early | Every service starts, databases included. | Live |
| 10 | Paused indefinitely | Resume it | Every service starts, and the pause is gone. | Live |
| 11 | Running on demand | Keep it running for 4 hours | The end moves to 4 hours from now. | Live |
| 12 | Running on demand, outside its running hours | Put it back on its schedule | It pauses. | Live |
| 13 | Running on demand, inside its running hours | Put it back on its schedule | It keeps running. | Live |
| 14 | Running on demand, outside its running hours | The time is up | It pauses by itself. | Live |
| 15 | Running on demand, inside its running hours | The time is up | It keeps running. | Live |

## Schedule

| # | Before | What happens | What should follow | Tested |
| --- | --- | --- | --- | --- |
| 16 | Paused by its schedule | Its running hours begin | It starts by itself. | Live |
| 17 | Running on its schedule | Its running hours end | It pauses by itself, and says when it starts again. | Live |

## No running hours

These namespaces only run when someone resumes them: `downscaler/uptime` is `never`.

| # | Before | What happens | What should follow | Tested |
| --- | --- | --- | --- | --- |
| 18 | Paused by its schedule, which never starts it | Resume it for 2 hours | Every service starts. The card says it pauses again when the time is up. | Live |
| 19 | Running on demand | Click "Pause it now" | Every service stops, until someone resumes it. | Live |
| 20 | Running on demand | The time is up | It pauses by itself, until someone resumes it. | Live |

## Problems

| # | Before | What happens | What should follow | Tested |
| --- | --- | --- | --- | --- |
| 21 | Told to pause and to keep running at once | Clear both settings | It says "Needs attention" until they are cleared, then follows its schedule. | Live |
| 22 | Locked by a setting that keeps it running | Clear the setting | It says which setting, then follows its schedule. | Live |
| 23 | Locked by a setting that keeps it paused | Clear the setting | It says which setting, then starts again. | Live |
| 24 | Resuming, but the cluster has no room for one service | Room appears | That service shows as waiting, then starts. | Live. An integration test covers pausing it while one service is stuck. |
| 25 | Any | Argo CD can't be reached | It keeps the last answer and says it may be out of date, then recovers. | Live |
| 26 | Any | Argo CD refuses the action | It shows Argo CD's reason, and nothing changes. | Live |
| 27 | Pause isn't turned on | Open the Application | There is no PAUSE item, and the Pause view says it isn't turned on. | Live |
| 28 | Still stopping or starting | Put it back on its schedule before it finishes | It changes direction and settles. | Live, for stopping |
| 29 | A setting the panel can't read | Clear the setting | It says "Locked" and names the setting, then follows its schedule. | Not live |
| 30 | A pause or resume planned for later | Wait for it to begin | It follows its schedule until then. The card says when it begins, and can cancel it. | Live, for a pause. Unit tests cover a resume, and an integration test covers cancelling. |
| 31 | Running hours the panel can't read, or none set on the namespace | Pause it, then resume it | It says it can't read them, and shows Running or Paused by what is running. | Not live. Unit, integration and screen tests cover what it shows. |
| 32 | Any | Someone without permission tries to pause it | Argo CD refuses, and nothing changes. | Not live. An integration test covers the message. |
| 33 | Any | Pause it while the downscaler isn't running | Nothing stops. The panel says "Pausing" for as long as that lasts, and offers Resume. | Not live. An integration test covers resuming it. |
| 34 | Paused, with a pod that pausing doesn't stop, such as a DaemonSet's | Open the panel | It says "Paused", and that the pod is still running. | Not live. Unit and integration tests cover it. |
| 35 | No running hours it can read, and Argo CD won't show any of its services | Open the panel | It says "Unknown", and offers no action. | Not live. Unit, integration and screen tests cover it. |

## How it looks

| What | How it is checked |
| --- | --- |
| The PAUSE item looks like Argo CD's own Healthy, in light and dark | Live |
| Every screen matches its approved picture, in light and dark, on React 16 and 19 | Screen tests, in [`ui/test/screens`](../ui/test/screens) |

## What the live tests leave out

- Argo CD 3.3 and 3.4. The live tests run on 3.5.
- Databases following running hours. Scenarios 1, 9 and 13 include them, but the rest use
  a small demo without any.
- The name of whoever paused or resumed it. Nobody signs in to the test Argo CD, so the
  card says "by hand".
- "End of day", which needs the test to wait until midnight. The integration tests check
  the time it asks for.

## How the live tests run

The tests run at the same time, each on a small demo namespace of its own, so they can't get
in each other's way. `SMALL_DEMOS` sets how many: 6 by default, and 4 on GitHub. Each test
puts its demo back to running and always on before it starts.

The shortest time the panel offers is an hour. Where a test waits for a time to run out, it
clicks the real button and changes the end on its way to Argo CD, so that it is minutes away
(scenarios 5, 14, 15 and 20). Scenario 4 sets its short pause with kubectl.
