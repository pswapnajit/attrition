import { useEffect, useMemo, useState } from 'preact/hooks';
import type { StateAction } from '../engine/predict';
import { ForcedPick, forecastSeries, planSeries, SeriesForecast, SeriesOptions, SeriesPlan } from '../engine/series';
import type { Side } from '../engine/types';
import { DraftBoard } from './DraftBoard';
import { Method } from './Method';
import { download, Loaded, loadBundle, prepare } from './model';
import { Scouting } from './Scouting';
import { SeriesView } from './SeriesView';

export interface PlayedGame {
  usSide: Side;
  actions: StateAction[];
  winner: 'us' | 'them';
}

type Tab = 'series' | 'draft' | 'scout' | 'method';
const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: 'series', label: 'Series plan', hint: 'How Fearless erodes both rosters, and what to do about it' },
  { id: 'draft', label: 'Draft board', hint: 'Live board: predictions, locks and win chance per slot' },
  { id: 'scout', label: 'Opponent report', hint: 'Printable scouting sheet' },
  { id: 'method', label: 'Method', hint: 'How each number is made, and how well it holds up' },
];

const DAY = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

export function App() {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadBundle()
      .then((b) => new Promise<Loaded>((res) => setTimeout(() => res(prepare(b)), 20)))
      .then(setData)
      .catch((e) => setError(String(e)));
  }, []);
  if (error) return <div class="splash">Could not load data: {error}</div>;
  if (!data) return <div class="splash"><div class="logo">ATTRITION</div><div class="muted">Indexing games, repairing roles, fitting the win model…</div></div>;
  return <WarRoom data={data} />;
}

function WarRoom({ data }: { data: Loaded }) {
  const { league } = data;
  const teams = useMemo(() => league.activeTeams().filter((t) => t.games >= 6), [league]);
  const defaultUs = teams.find((t) => t.name === 'Cloud9 Kia')?.id ?? teams[0].id;
  const [us, setUs] = useState(defaultUs);
  const opponents = useMemo(() => {
    // Most frequent recent opponents first: the teams a coach is actually preparing for.
    const counts = new Map<string, number>();
    for (const g of league.teamGames(us).slice(-120)) counts.set(g.oppId, (counts.get(g.oppId) ?? 0) + 1);
    return teams.filter((t) => t.id !== us).sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || b.lastPlayed - a.lastPlayed);
  }, [us, teams]);
  const [them, setThem] = useState(opponents[0].id);
  useEffect(() => {
    if (them === us || !opponents.some((t) => t.id === them)) setThem(opponents[0].id);
  }, [us]);
  const [bestOf, setBestOf] = useState<3 | 5>(5);
  const [asOfStr, setAsOfStr] = useState(isoDay(league.lastDate + DAY));
  const asOf = Date.parse(asOfStr + 'T00:00:00Z');
  const [firstSide, setFirstSide] = useState<Side>('blue');
  const [played, setPlayed] = useState<PlayedGame[]>([]);
  const [forced, setForced] = useState<ForcedPick[]>([]);
  const [tab, setTab] = useState<Tab>(() => {
    const h = location.hash.slice(1) as Tab;
    return TABS.some((t) => t.id === h) ? h : 'series';
  });
  useEffect(() => {
    history.replaceState(null, '', '#' + tab);
  }, [tab]);
  useEffect(() => {
    const onHash = () => {
      const h = location.hash.slice(1) as Tab;
      if (TABS.some((t) => t.id === h)) setTab(h);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // A new matchup starts a new series.
  useEffect(() => {
    setPlayed([]);
    setForced([]);
  }, [us, them, bestOf, asOfStr]);

  const opts: SeriesOptions = useMemo(
    () => ({
      us,
      them,
      bestOf,
      asOf,
      usFirstSide: played[0]?.usSide ?? firstSide,
      played: played.map((g) => g.actions.filter((a) => a.kind === 'pick').map((a) => a.champion)),
      iterations: 200,
      seed: 7,
    }),
    [us, them, bestOf, asOf, firstSide, played],
  );

  const [sim, setSim] = useState<{ base: SeriesForecast; what?: SeriesForecast; plan: SeriesPlan; ms: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setBusy(true);
    const id = setTimeout(() => {
      const t = performance.now();
      const base = forecastSeries(league, opts);
      const live = forced.filter((f) => f.game > played.length);
      const what = live.length ? forecastSeries(league, { ...opts, forced: live }) : undefined;
      const plan = planSeries(league, opts, base);
      setSim({ base, what, plan, ms: Math.round(performance.now() - t) });
      setBusy(false);
    }, 30);
    return () => clearTimeout(id);
  }, [opts, forced]);

  const usName = league.teams.get(us)?.name ?? us;
  const themName = league.teams.get(them)?.name ?? them;
  const toggleForced = (f: ForcedPick) =>
    setForced((xs) => (xs.some((x) => x.champion === f.champion && x.team === f.team) ? xs.filter((x) => !(x.champion === f.champion && x.team === f.team)) : [...xs, f]));

  const exportPlan = () => {
    if (!sim) return;
    const body = {
      generated: new Date().toISOString(),
      source: data.source,
      matchup: { us: usName, them: themName, bestOf, asOf: asOfStr },
      played: played.map((g, i) => ({ game: i + 1, usSide: g.usSide, winner: g.winner, actions: g.actions })),
      committed: forced,
      plan: sim.plan,
      erosion: (sim.what ?? sim.base).players.map((p) => ({ team: p.team, player: p.name, role: p.role, remaining: p.remaining })),
    };
    download(`attrition-${usName}-vs-${themName}.json`.replace(/\s+/g, '_'), JSON.stringify(body, null, 2));
  };

  return (
    <div class="shell">
      <header class="top">
        <div class="brand">
          <span class="logo">ATTRITION</span>
          <span class="tag">Fearless war room</span>
        </div>
        <div class="controls">
          <label>
            <span>Us</span>
            <select value={us} onChange={(e) => setUs((e.target as HTMLSelectElement).value)}>
              {teams.map((t) => (
                <option value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
          <span class="vs">vs</span>
          <label>
            <span>Them</span>
            <select value={them} onChange={(e) => setThem((e.target as HTMLSelectElement).value)}>
              {opponents.map((t) => (
                <option value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
          <div class="seg" role="group" aria-label="Series length">
            {([3, 5] as const).map((n) => (
              <button class={bestOf === n ? 'on' : ''} onClick={() => setBestOf(n)}>
                Bo{n}
              </button>
            ))}
          </div>
          <label>
            <span>G1 side</span>
            <div class="seg">
              {(['blue', 'red'] as const).map((s) => (
                <button class={(played[0]?.usSide ?? firstSide) === s ? 'on ' + s : s} disabled={played.length > 0} onClick={() => setFirstSide(s)}>
                  {s === "blue" ? "Blue" : "Red"}
                </button>
              ))}
            </div>
          </label>
          <label>
            <span>As of</span>
            <input type="date" value={asOfStr} onChange={(e) => setAsOfStr((e.target as HTMLInputElement).value)} />
          </label>
        </div>
        <div class="meta-right">
          <span class={'badge ' + data.source} title={data.source === 'grid' ? 'Official GRID series data, served from this machine only' : 'Fictional league generated for the public demo'}>
            {data.source === 'grid' ? 'GRID data · local' : 'Synthetic demo data'}
          </span>
          <button class="ghost" onClick={exportPlan} disabled={!sim}>
            Export
          </button>
          <button class="ghost" onClick={() => window.print()}>
            Print
          </button>
        </div>
      </header>

      <nav class="tabs">
        {TABS.map((t) => (
          <button class={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)} title={t.hint}>
            {t.label}
          </button>
        ))}
        <div class="series-strip">
          {Array.from({ length: bestOf }, (_, i) => {
            const g = played[i];
            const cls = g ? (g.winner === 'us' ? 'w' : 'l') : i === played.length ? 'now' : '';
            return (
              <span class={'pip ' + cls} title={g ? `G${i + 1}: ${g.winner === 'us' ? usName : themName} won` : i === played.length ? 'Next game' : ''}>
                G{i + 1}
              </span>
            );
          })}
          {busy && <span class="muted small">simulating…</span>}
        </div>
      </nav>

      <main class="content">
        {tab === 'series' && sim && (
          <SeriesView data={data} opts={opts} sim={sim} usName={usName} themName={themName} forced={forced} toggleForced={toggleForced} played={played} />
        )}
        {tab === 'draft' && (
          <DraftBoard
            data={data}
            opts={opts}
            usName={usName}
            themName={themName}
            played={played}
            onFinish={(g) => setPlayed((xs) => [...xs, g])}
            onUndoGame={() => setPlayed((xs) => xs.slice(0, -1))}
            forced={forced}
            nextSide={played.length ? (played[played.length - 1].usSide === 'blue' ? 'red' : 'blue') : firstSide}
          />
        )}
        {tab === 'scout' && <Scouting data={data} us={us} them={them} asOf={asOf} sim={sim} />}
        {tab === 'method' && <Method data={data} />}
      </main>
      <footer class="foot muted small">
        {league.games.length} games · {league.teams.size} teams · {isoDay(league.firstDate)} → {isoDay(league.lastDate)} · loaded in {data.loadMs} ms
        {sim && <> · last forecast {sim.ms} ms ({sim.base.iterations} simulated series)</>}
        {' · '}Not affiliated with Riot Games or any team. Champion names are text only.
      </footer>
    </div>
  );
}
