import { useMemo, useState } from 'preact/hooks';
import { macroProfile } from '../engine/macro';
import { DEFAULT_POOL, teamPools } from '../engine/pools';
import type { SeriesForecast, SeriesPlan } from '../engine/series';
import { Count, teamTendencies } from '../engine/tendencies';
import type { Role } from '../engine/types';
import { download, Loaded, pct, ROLE_SHORT } from './model';

interface Props {
  data: Loaded;
  us: string;
  them: string;
  asOf: number;
  sim: { base: SeriesForecast; plan: SeriesPlan } | null;
}

export function Scouting({ data, us, them, asOf, sim }: Props) {
  const { league } = data;
  const [who, setWho] = useState<'them' | 'us'>('them');
  const [windowDays, setWindowDays] = useState(180);
  const teamId = who === 'them' ? them : us;
  const name = league.teams.get(teamId)?.name ?? teamId;
  const td = useMemo(() => teamTendencies(league, teamId, asOf, windowDays), [teamId, asOf, windowDays]);
  const mp = useMemo(() => macroProfile(league, teamId, asOf, windowDays), [teamId, asOf, windowDays]);
  const pools = useMemo(() => teamPools(league, teamId, { ...DEFAULT_POOL, asOf }), [teamId, asOf]);
  const recent = league.teamGames(teamId, asOf).filter((g) => g.t >= asOf - windowDays * 86_400_000);
  const wins = recent.filter((g) => g.won).length;

  const csv = () => {
    const rows = [['player', 'role', 'champion', 'games', 'wins', 'share_of_pool', 'last_played']];
    for (const p of pools) for (const e of p.entries) rows.push([p.player.name, p.role, e.champion, String(e.games), String(e.wins), e.share.toFixed(3), new Date(e.lastPlayed).toISOString().slice(0, 10)]);
    download(`${name.replace(/\s+/g, '_')}-pools.csv`, rows.map((r) => r.map((x) => `"${x.replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
  };

  return (
    <div class="scout">
      <section class="scout-head">
        <div>
          <h2>{name}</h2>
          <div class="muted">
            Last {windowDays} days: {recent.length} games, {wins}–{recent.length - wins}. Every rate below shows its sample as n/N.
          </div>
        </div>
        <div class="seg">
          <button class={who === 'them' ? 'on' : ''} onClick={() => setWho('them')}>
            Opponent
          </button>
          <button class={who === 'us' ? 'on' : ''} onClick={() => setWho('us')}>
            Us (self-scout)
          </button>
        </div>
        <div class="seg">
          {[90, 180, 365].map((d) => (
            <button class={windowDays === d ? 'on' : ''} onClick={() => setWindowDays(d)}>
              {d}d
            </button>
          ))}
        </div>
        <button class="ghost" onClick={csv}>
          Pools CSV
        </button>
      </section>

      {td.games < 8 && <div class="warn">Only {td.games} games in this window. Treat every number here as a hint, not a pattern.</div>}

      <section class="panel">
        <div class="panel-head">
          <h2>Champion pools</h2>
          <p class="muted small">Recency-weighted (half-life 120 days, last 400 days). Share = how much of the player's recent play is on that champion.</p>
        </div>
        <div class="pools">
          {pools.map((p) => (
            <div class="pool">
              <div class="pool-head">
                <span class="role">{ROLE_SHORT[p.role]}</span> <strong>{p.player.name}</strong> <span class="muted small">{p.games} games · {p.entries.length} champions</span>
              </div>
              <table class="mini-table">
                <tbody>
                  {p.entries.slice(0, 7).map((e) => (
                    <tr>
                      <td class="champ">{e.champion}</td>
                      <td class="bar-cell">
                        <span class="bar-inline">
                          <i style={{ width: `${Math.min(100, e.share * 300)}%` }} />
                        </span>
                      </td>
                      <td class="num">{pct(e.share)}</td>
                      <td class="num muted">
                        {e.games}g {e.wins}W
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </section>

      <div class="two">
        <section class="panel">
          <h2>Draft habits</h2>
          <CountList title="First pick (their first champion of the draft)" xs={td.firstPicks} />
          <CountList title="Phase-1 bans on blue side" xs={td.firstBans.blue} />
          <CountList title="Phase-1 bans on red side" xs={td.firstBans.red} />
          <CountList title="Game 1 openers (picked in their game 1s)" xs={td.game1Openers} />
          <RoleBars title="First-rotation picks go to" xs={td.firstPickRole} />
          <RoleBars title="Last pick (counter-pick) goes to" xs={td.lastPickRole} />
          <RoleBars title="Their bans target" xs={td.banRole} />
          <p class="small">
            Flex picks in the first rotation: <b>{pct(td.flexShare.rate)}</b> <span class="muted">({td.flexShare.n}/{td.flexShare.of})</span>
          </p>
        </section>

        <section class="panel">
          <h2>Fearless shift</h2>
          <p class="muted small">How far each game pushes them off comfort. Top-3 = one of the player's three most-played champions going into that game. Fresh = not played in the previous 400 days.</p>
          <table class="shift">
            <thead>
              <tr>
                <th />
                <th class="num">Top-3 comfort</th>
                <th class="num">Fresh pick</th>
                <th class="num">Player-games</th>
              </tr>
            </thead>
            <tbody>
              {td.fearless.map((f) => (
                <tr>
                  <td>{f.bucket}</td>
                  <td class="num">{f.picks ? pct(f.top3) : '–'}</td>
                  <td class="num">{f.picks ? pct(f.fresh) : '–'}</td>
                  <td class="num muted">{f.picks}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h2 class="gap">Early game (first 20 min)</h2>
          {mp.games === 0 ? (
            <p class="muted">No in-game events for this window.</p>
          ) : (
            <>
              <Rate label="First blood" c={mp.firstBlood} />
              <Rate label="First tower" c={mp.firstTower} extra={mp.firstTowerMinute ? `median ${mp.firstTowerMinute.toFixed(1)} min` : undefined} />
              <Rate label="First dragon" c={mp.firstDragon} />
              <Rate label="Rift Herald" c={mp.herald} />
              <Rate label="2+ void grubs" c={mp.grubs.twoPlus} extra={`avg ${mp.grubs.mean.toFixed(1)} of 3`} />
              <div class="sub">First objective they take</div>
              {mp.firstObjective.map((c) => (
                <Rate label={c.key.replace('_', ' ')} c={c} />
              ))}
              <div class="sub">Jungler's first scuttle crab</div>
              <Rate label="Blue side: top river" c={mp.firstScuttle.blue[0]} />
              <Rate label="Red side: bot river" c={mp.firstScuttle.red[1]} />
              <div class="sub">Win rate</div>
              <Rate label="With first tower" c={mp.firstTowerWin.with} />
              <Rate label="Without first tower" c={mp.firstTowerWin.without} />
            </>
          )}
        </section>
      </div>

      {who === 'them' && sim && (
        <section class="panel print-keep">
          <h2>Series plan summary</h2>
          <div class="three">
            <div>
              <div class="sub">Deny early</div>
              <ul class="plain">
                {sim.plan.denyEarly.slice(0, 5).map((x) => (
                  <li>
                    <b>{x.champion}</b> <span class="muted small">{x.evidence}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <div class="sub">Late bans</div>
              <ul class="plain">
                {sim.plan.lateBans.map((lb) => (
                  <li>
                    <b>G{lb.game}</b>: {lb.items.slice(0, 4).map((x) => x.champion).join(', ')}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <div class="sub">Hold for the decider</div>
              <ul class="plain">
                {sim.plan.reserves.slice(0, 5).map((x) => (
                  <li>
                    <b>{x.champion}</b> <span class="muted small">{x.evidence}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

function CountList({ title, xs }: { title: string; xs: Count[] }) {
  return (
    <div class="count-list">
      <div class="sub">{title}</div>
      {xs.length === 0 ? (
        <span class="muted small">no data</span>
      ) : (
        xs.slice(0, 6).map((c) => (
          <span class="chip" title={c.wins !== undefined ? `${c.wins} wins in ${c.n} games` : ''}>
            {c.key} <b>{c.n}</b>
            <span class="muted">/{c.of}</span>
          </span>
        ))
      )}
    </div>
  );
}

function RoleBars({ title, xs }: { title: string; xs: Count[] }) {
  return (
    <div class="role-bars">
      <div class="sub">{title}</div>
      <div class="rb">
        {xs.map((c) => (
          <div class="rb-item" title={`${c.n}/${c.of}`}>
            <div class="rb-bar">
              <i style={{ height: `${Math.round(c.rate * 100)}%` }} />
            </div>
            <div class="small">{ROLE_SHORT[c.key as Role]}</div>
            <div class="small muted">{pct(c.rate)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Rate({ label, c, extra }: { label: string; c: Count; extra?: string }) {
  return (
    <div class="rate">
      <span>{label}</span>
      <span class="bar-inline">
        <i style={{ width: pct(c.rate) }} />
      </span>
      <b class="num">{c.of ? pct(c.rate) : '–'}</b>
      <span class="muted small num">
        {c.n}/{c.of}
      </span>
      {extra && <span class="muted small">{extra}</span>}
    </div>
  );
}
