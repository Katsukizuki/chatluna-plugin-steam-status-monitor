import assert from 'node:assert/strict'

// Runs from each freshly installed archive. No real player, transport or host database.
export async function checkTrial(plugin) {
  let minute=0
  const trial=await plugin.createTrial({player:'12345678',apiKey:'A'.repeat(32),
    now:()=>Date.UTC(2026,11,15,0,minute),
    request:async url=>{
      assert.equal(url.hostname,'api.steampowered.com')
      assert.equal(url.pathname,'/ISteamUser/GetPlayerSummaries/v2/')
      const active=minute>=1 && minute<4
      const player={steamid:url.searchParams.get('steamids'),personastate:1,communityvisibilitystate:3,
        ...(active && {gameid:'730',gameextrainfo:'Fixture'})}
      return Response.json({response:{players:[player]}})
    }})
  try {
    for(minute=0;minute<=7;minute++) await trial.sample()
    const result=trial.report()
    assert.equal(result.valid,8)
    assert.equal(result.closedPairs,1)
    assert.deepEqual(result.minutes,[3])
    assert.equal(result.suppressed,2)
    assert.equal(result.sends+result.queued,0)
    console.log('P12 installed trial: 8 samples, 1 complete session, 3 minutes, 0 messages')
  } finally {await trial.stop()}
}
