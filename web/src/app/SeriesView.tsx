import { useEffect, useState } from 'preact/hooks';
import type { ForcedPick, PlanItem, PlayerErosion, SeriesForecast, SeriesOptions, SeriesPlan } from '../engine/series';
import type { PlayedGame } from './App';
import { Loaded, pct, ROLE_SHORT } from './model';

interface Props {
  data: Loaded;
  opts: SeriesOptions;
  sim: { base: SeriesForecast; what?: SeriesForecast; plan: SeriesPlan };
  usName: string;
  themName: string;
  forced: ForcedPick[];
  toggleForced: (f: ForcedPick) => void;
  played: PlayedGame[];
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function SeriesView({ data, opts, sim, usName, themName, forced, toggleForced, played }: Props) {
  const { base, what, plan } = sim;
  const n = base.bestOf;
  const last = n - 1;
  const cur = what ?? base;
  const them = cur.players.filter((p) => p.team === 'them');
  const us = cur.players.filter((p) => p.team === 'us');
  const baseThem = base.players.filter((p) => p.team === 'them');
  const exposed = [...them].sort((a, b) => a.remaining[last] - b.remaining[last])[0];
  const isForced = (champion: string) => forced.some((f) => f.champion === champion && f.team === 'us');
  const nextGame = played.length + 1;

  return (
    <div class="series">
      <section class="kpis">
        <Kpi
          label={`${themName}: comfort left by G${n}`}
          value={pct(mean(them.map((p) => p.remaining[last])), 1)}
          was={what ? pct(mean(baseThem.map((p) => p.remaining[last])), 1) : undefined}
          note="Average share of each player's recent champion pool still pickable if the series goes the distance."
          tone="them"
        />
        <Kpi label={`${usName}: comfort left by G${n}`} value={pct(mean(us.map((p) => p.remaining[last])), 1)} note="Same measure for our five. Spend our comfort where it denies theirs." tone="us" />
        {exposed && (
          <Kpi
            label="Most exposed opponent"
            value={`${exposed.name} · ${ROLE_SHORT[exposed.role]}`}
            note={`${pct(exposed.remaining[last])} of ${exposed.name}'s pool survives to G${n}. Top picks: ${exposed.top
              .slice(0, 3)
              .map((t) => t.champion)
              .join(', ')}.`}
            tone="them"
          />
        )}
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2>Pool erosion</h2>
          <p class="muted">
            {base.iterations} simulated {n}-game series. Both teams draft the way they have recently; every pick is locked for the rest of the series. Cells show
            how much of each player's recency-weighted pool is still open at the start of each game.
            {what && <strong class="accent"> What-if applied: our commitments below.</strong>}
          </p>
        </div>
        <ErosionTable players={cur.players} base={what ? base.players : undefined} n={n} played={played.length} />
      </section>

      <section class="plan">
        <PlanColumn
          title="Deny early"
          sub="Comfort picks both teams share. Whoever locks one first takes it away from the other for the whole series."
          items={plan.denyEarly}
          action={(it) => (
            <button class={'mini ' + (isForced(it.champion) ? 'on' : '')} onClick={() => toggleForced({ game: Math.max(1, nextGame), team: 'us', champion: it.champion })}>
              {isForced(it.champion) ? 'Committed' : `We pick in G${nextGame}`}
            </button>
          )}
        />
        <div class="col">
          <h3>Late-game bans</h3>
          <p class="muted small">Once Fearless has burned their first choices, these champions are most of what each opponent has left.</p>
          {plan.lateBans.length === 0 && <p class="muted">A Bo3 decider is game 3: see the G3 list in a Bo5 forecast.</p>}
          {plan.lateBans.map((lb) => (
            <div class="late">
              <div class="late-g">G{lb.game}</div>
              <ol>
                {lb.items.slice(0, 5).map((it) => (
                  <li title={it.reason + '\n' + it.evidence}>
                    <span class="champ">{it.champion}</span> <span class="role">{it.role ? ROLE_SHORT[it.role] : ''}</span>
                    <span class="bar-inline">
                      <i style={{ width: `${Math.round(it.score * 100)}%` }} />
                    </span>
                    <span class="num">{pct(it.score)}</span>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
        <PlanColumn
          title="Hold for the decider"
          sub="Our comfort picks they rarely ban or play. Keep them for the games where pools run dry."
          items={plan.reserves}
          action={(it) => (
            <button class={'mini ' + (isForced(it.champion) ? 'on' : '')} onClick={() => toggleForced({ game: Math.min(n, Math.max(3, nextGame)), team: 'us', champion: it.champion })}>
              {isForced(it.champion) ? 'Committed' : `Save for G${Math.min(n, Math.max(3, nextGame))}`}
            </button>
          )}
        />
      </section>

      <Commitments data={data} forced={forced} toggleForced={toggleForced} n={n} nextGame={nextGame} opts={opts} />
    </div>
  );
}

function Kpi({ label, value, note, was, tone }: { label: string; value: string; note: string; was?: string; tone: 'us' | 'them' }) {
  return (
    <div class={'kpi ' + tone}>
      <div class="kpi-label">{label}</div>
      <div class="kpi-value">
        {was && was !== value && <span class="was">{was} → </span>}
        {value}
      </div>
      <div class="kpi-note muted small">{note}</div>
    </div>
  );
}

function ErosionTable({ players, base, n, played }: { players: PlayerErosion[]; base?: PlayerErosion[]; n: number; played: number }) {
  const rows = [...players.filter((p) => p.team === 'them'), ...players.filter((p) => p.team === 'us')];
  const avail = Math.min(2, n - 1);
  return (
    <div class="table-wrap">
      <table class="erosion">
        <thead>
          <tr>
            <th>Player</th>
            <th class="num">Games</th>
            {Array.from({ length: n }, (_, g) => (
              <th class={'num ' + (g < played ? 'done' : '')}>G{g + 1}</th>
            ))}
            <th>Top champions · chance still open in G{avail + 1}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p, i) => {
            const b = base?.find((x) => x.name === p.name && x.team === p.team);
            return (
              <tr class={p.team + (i === 5 ? ' split' : '')}>
                <td>
                  <span class={'dot ' + p.team} />
                  <strong>{p.name}</strong> <span class="role">{ROLE_SHORT[p.role]}</span>
                </td>
                <td class="num muted">{p.poolGames}</td>
                {p.remaining.map((v, g) => {
                  const d = b ? v - b.remaining[g] : 0;
                  return (
                    <td class="cell">
                      <div class={'meter ' + p.team} style={{ '--v': v } as any}>
                        <span>{Math.round(v * 100)}</span>
                        {Math.abs(d) >= 0.02 && <em class={d < 0 ? 'down' : 'up'}>{d > 0 ? '+' : ''}{Math.round(d * 100)}</em>}
                      </div>
                    </td>
                  );
                })}
                <td class="tops">
                  {p.top.slice(0, 5).map((t) => (
                    <span class={'chip ' + (t.available[avail] < 0.4 ? 'gone' : '')} title={`${t.games} games, ${pct(t.share)} of pool. Still open: ${t.available.map((a, g) => `G${g + 1} ${pct(a)}`).join(', ')}`}>
                      {t.champion} <b>{pct(t.available[avail])}</b>
                    </span>
                  ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PlanColumn({ title, sub, items, action }: { title: string; sub: string; items: PlanItem[]; action: (it: PlanItem) => preact.JSX.Element }) {
  return (
    <div class="col">
      <h3>{title}</h3>
      <p class="muted small">{sub}</p>
      {items.length === 0 && <p class="muted">Nothing stands out for this matchup.</p>}
      {items.map((it) => (
        <div class="card">
          <div class="card-head">
            <span class="champ">{it.champion}</span>
            {it.role && <span class="role">{ROLE_SHORT[it.role]}</span>}
            <span class="spacer" />
            {action(it)}
          </div>
          <p>{it.reason}</p>
          <p class="evidence">{it.evidence}</p>
        </div>
      ))}
    </div>
  );
}

function Commitments({ data, forced, toggleForced, n, nextGame, opts }: { data: Loaded; forced: ForcedPick[]; toggleForced: (f: ForcedPick) => void; n: number; nextGame: number; opts: SeriesOptions }) {
  const [champ, setChamp] = useState('');
  const [game, setGame] = useState(nextGame);
  useEffect(() => setGame((g) => Math.max(g, nextGame)), [nextGame]);
  const locked = new Set((opts.played ?? []).flat());
  const valid = data.league.champions.includes(champ) && !locked.has(champ);
  return (
    <section class="panel commit">
      <div class="panel-head">
        <h2>What if we commit?</h2>
        <p class="muted">
          Lock a champion into a game for us and the forecast reruns: watch which opponent cells drop. Picking a shared comfort champion early is how you spend
          one pick to take options away from them for the rest of the series.
        </p>
      </div>
      <div class="commit-row">
        <input list="champions" placeholder="Champion" value={champ} onInput={(e) => setChamp((e.target as HTMLInputElement).value)} />
        <select value={game} onChange={(e) => setGame(+(e.target as HTMLSelectElement).value)}>
          {Array.from({ length: n }, (_, i) => i + 1)
            .filter((g) => g >= nextGame)
            .map((g) => (
              <option value={g}>Game {g}</option>
            ))}
        </select>
        <button
          disabled={!valid}
          onClick={() => {
            toggleForced({ game, team: 'us', champion: champ });
            setChamp('');
          }}
        >
          Commit
        </button>
        <datalist id="champions">
          {data.league.champions.filter((c) => !locked.has(c)).map((c) => (
            <option value={c} />
          ))}
        </datalist>
      </div>
      <div class="chips">
        {forced.length === 0 && <span class="muted small">No commitments yet.</span>}
        {forced.map((f) => (
          <button class="chip us" onClick={() => toggleForced(f)} title="Remove">
            G{f.game}: {f.champion} ✕
          </button>
        ))}
      </div>
    </section>
  );
}
