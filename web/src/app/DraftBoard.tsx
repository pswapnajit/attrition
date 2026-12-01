import { useEffect, useMemo, useState } from 'preact/hooks';
import { assignRoles, DraftState, scoreSlot, StateAction } from '../engine/predict';
import { DRAFT_ORDER } from '../engine/rules';
import type { ForcedPick, SeriesOptions } from '../engine/series';
import type { Role, Side } from '../engine/types';
import type { PlayedGame } from './App';
import { ctxFor, Loaded, pct, ROLE_SHORT, winChance } from './model';

interface Props {
  data: Loaded;
  opts: SeriesOptions;
  usName: string;
  themName: string;
  played: PlayedGame[];
  forced: ForcedPick[];
  nextSide: Side;
  onFinish: (g: PlayedGame) => void;
  onUndoGame: () => void;
}

export function DraftBoard({ data, opts, usName, themName, played, forced, nextSide, onFinish, onUndoGame }: Props) {
  const { league } = data;
  const [usSide, setUsSide] = useState<Side>(nextSide);
  const [actions, setActions] = useState<StateAction[]>([]);
  const [typed, setTyped] = useState('');
  useEffect(() => {
    setUsSide(nextSide);
    setActions([]);
  }, [played.length, opts.us, opts.them, nextSide]);

  const gameNo = played.length + 1;
  const need = Math.ceil(opts.bestOf / 2);
  const usWins = played.filter((g) => g.winner === 'us').length;
  const themWins = played.length - usWins;
  const over = usWins >= need || themWins >= need;

  const blueId = usSide === 'blue' ? opts.us : opts.them;
  const redId = usSide === 'blue' ? opts.them : opts.us;
  const ctx = ctxFor(data, blueId, redId, opts.asOf);
  const locked = useMemo(() => new Set(played.flatMap((g) => g.actions.filter((a) => a.kind === 'pick').map((a) => a.champion))), [played]);
  const prevBans = useMemo(() => {
    const usB = new Set<string>();
    const themB = new Set<string>();
    for (const g of played) for (const a of g.actions) if (a.kind === 'ban') (a.side === g.usSide ? usB : themB).add(a.champion);
    return usSide === 'blue' ? { blue: usB, red: themB } : { blue: themB, red: usB };
  }, [played, usSide]);
  const state: DraftState = { actions, locked, prevBans };
  const slot = DRAFT_ORDER[actions.length];
  const ourTurn = slot && slot.side === usSide;
  const used = new Set(actions.map((a) => a.champion));
  const picksOf = (s: Side) => actions.filter((a) => a.kind === 'pick' && a.side === s).map((a) => a.champion);
  const bansOf = (s: Side) => actions.filter((a) => a.kind === 'ban' && a.side === s).map((a) => a.champion);
  const win = winChance(data, ctx, usSide, picksOf('blue'), picksOf('red'), opts.asOf);

  const preds = useMemo(() => (slot && !over ? scoreSlot(league, ctx, state, slot.kind, slot.side).slice(0, 10) : []), [actions, ctx, locked, over]);
  const themSide: Side = usSide === 'blue' ? 'red' : 'blue';

  // Fearless value of taking a champion away: how much of each opponent's still-open pool it is.
  const denyValue = (champion: string) => {
    let best = { name: '', share: 0 };
    for (const p of ctx.pools[themSide]) {
      const e = p.entries.find((x) => x.champion === champion);
      if (!e) continue;
      let open = 0;
      for (const x of p.entries) if (!locked.has(x.champion) && !used.has(x.champion)) open += x.share;
      const share = open > 0 ? e.share / open : 0;
      if (share > best.share) best = { name: p.player.name, share };
    }
    return best;
  };
  const comfort = (champion: string, s: Side) => {
    let best = { name: '', share: 0, games: 0 };
    for (const p of ctx.pools[s]) {
      const e = p.entries.find((x) => x.champion === champion);
      if (e && e.share > best.share) best = { name: p.player.name, share: e.share, games: e.games };
    }
    return best;
  };

  const act = (champion: string) => {
    if (!slot || used.has(champion) || locked.has(champion) || !league.champions.includes(champion)) return;
    setActions([...actions, { seq: slot.seq, kind: slot.kind, side: slot.side, champion }]);
    setTyped('');
  };
  const planned = forced.filter((f) => f.game === gameNo && !used.has(f.champion) && !locked.has(f.champion));

  return (
    <div class="board">
      <section class="board-top">
        <div class="game-title">
          <h2>
            Game {gameNo} <span class="muted">of up to {opts.bestOf}</span>
          </h2>
          <div class="muted small">
            Series {usWins}–{themWins} · {locked.size} champions locked by Fearless
          </div>
        </div>
        <div class="seg">
          {(['blue', 'red'] as const).map((s) => (
            <button class={usSide === s ? 'on ' + s : s} disabled={actions.length > 0} onClick={() => setUsSide(s)}>
              We are {s === "blue" ? "Blue" : "Red"}
            </button>
          ))}
        </div>
        <WinMeter p={win} usName={usName} themName={themName} />
      </section>

      {over ? (
        <section class="panel">
          <h2>Series over: {usWins > themWins ? usName : themName} wins {Math.max(usWins, themWins)}–{Math.min(usWins, themWins)}</h2>
          <button class="ghost" onClick={onUndoGame}>
            Undo last game
          </button>
        </section>
      ) : (
        <div class="board-grid">
          <TeamColumn side="blue" name={usSide === 'blue' ? usName : themName} us={usSide === 'blue'} picks={picksOf('blue')} bans={bansOf('blue')} slot={slot} data={data} pools={ctx.pools.blue} />

          <section class="panel next">
            {slot ? (
              <>
                <div class="next-head">
                  <span class={'slot-tag ' + slot.side}>{slot.label}</span>
                  <strong>{slot.side === usSide ? usName : themName}</strong>
                  <span class="muted">{ourTurn ? (slot.kind === 'pick' ? 'our pick: options' : 'our ban: targets') : `likely ${slot.kind}s`}</span>
                </div>
                {planned.length > 0 && ourTurn && slot.kind === 'pick' && (
                  <div class="planned">
                    Planned for this game:{' '}
                    {planned.map((f) => (
                      <button class="chip us" onClick={() => act(f.champion)}>
                        {f.champion}
                      </button>
                    ))}
                  </div>
                )}
                <ol class="preds">
                  {preds.map((p) => {
                    const dv = denyValue(p.champion);
                    const cf = comfort(p.champion, slot.side);
                    const ourPick = ourTurn && slot.kind === 'pick';
                    const delta = ourPick
                      ? winChance(data, ctx, usSide, slot.side === 'blue' ? [...picksOf('blue'), p.champion] : picksOf('blue'), slot.side === 'red' ? [...picksOf('red'), p.champion] : picksOf('red'), opts.asOf) - win
                      : 0;
                    return (
                      <li>
                        <button class="pred" onClick={() => act(p.champion)}>
                          <span class="champ">{p.champion}</span>
                          {p.why.role && <span class="role">{ROLE_SHORT[p.why.role]}</span>}
                          <span class="bar-inline">
                            <i style={{ width: `${Math.min(100, p.p * 250)}%` }} />
                          </span>
                          <span class="num">{pct(p.p, 1)}</span>
                        </button>
                        <div class="why small">
                          {slot.kind === 'pick' && cf.share > 0.04 && (
                            <span>
                              {cf.name}: {cf.games} games
                            </span>
                          )}
                          {ourPick && dv.share > 0.05 && gameNo < opts.bestOf && (
                            <span class="deny">
                              denies {pct(dv.share)} of {dv.name}'s open pool
                            </span>
                          )}
                          {slot.kind === 'ban' && dv.share > 0.05 && slot.side === usSide && (
                            <span class="deny">
                              {pct(dv.share)} of {dv.name}'s open pool
                            </span>
                          )}
                          {ourPick && Math.abs(delta) >= 0.002 && (
                            <span class={delta > 0 ? 'up' : 'down'}>
                              win {delta > 0 ? '+' : ''}
                              {(delta * 100).toFixed(1)}
                            </span>
                          )}
                          <span class="muted">
                            team {pct(p.why.team)} · meta {pct(p.why.meta)}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ol>
                <form
                  class="type-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    act(typed);
                  }}
                >
                  <input list="board-champions" placeholder={`Type the actual ${slot.kind}…`} value={typed} onInput={(e) => setTyped((e.target as HTMLInputElement).value)} />
                  <button type="submit" disabled={!league.champions.includes(typed) || used.has(typed) || locked.has(typed)}>
                    Lock in
                  </button>
                  <datalist id="board-champions">
                    {league.champions.filter((c) => !used.has(c) && !locked.has(c)).map((c) => (
                      <option value={c} />
                    ))}
                  </datalist>
                </form>
                <div class="row-btns">
                  <button class="ghost" disabled={!actions.length} onClick={() => setActions(actions.slice(0, -1))}>
                    Undo
                  </button>
                  <button class="ghost" disabled={!actions.length} onClick={() => setActions([])}>
                    Clear game
                  </button>
                  {played.length > 0 && (
                    <button class="ghost" onClick={onUndoGame}>
                      Reopen G{played.length}
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div class="finish">
                <h3>Draft complete. Who won game {gameNo}?</h3>
                <p class="muted small">All ten picks get locked for the rest of the series, and the series plan reruns from game {gameNo + 1}.</p>
                <div class="row-btns">
                  <button onClick={() => onFinish({ usSide, actions, winner: 'us' })}>{usName}</button>
                  <button onClick={() => onFinish({ usSide, actions, winner: 'them' })}>{themName}</button>
                  <button class="ghost" onClick={() => setActions(actions.slice(0, -1))}>
                    Undo
                  </button>
                </div>
              </div>
            )}
          </section>

          <TeamColumn side="red" name={usSide === 'red' ? usName : themName} us={usSide === 'red'} picks={picksOf('red')} bans={bansOf('red')} slot={slot} data={data} pools={ctx.pools.red} />
        </div>
      )}

      <section class="panel">
        <div class="panel-head">
          <h2>Locked by Fearless</h2>
          <p class="muted small">Picked in earlier games of this series: neither team can play them again.</p>
        </div>
        {played.length === 0 && <p class="muted">Nothing yet. Finish a draft above and its ten picks land here.</p>}
        {played.map((g, i) => (
          <div class="locked-row">
            <span class={'pip ' + (g.winner === 'us' ? 'w' : 'l')}>G{i + 1}</span>
            <span class="muted small">{usName}</span>
            {g.actions.filter((a) => a.kind === 'pick' && a.side === g.usSide).map((a) => (
              <span class="chip us">{a.champion}</span>
            ))}
            <span class="muted small">{themName}</span>
            {g.actions.filter((a) => a.kind === 'pick' && a.side !== g.usSide).map((a) => (
              <span class="chip them">{a.champion}</span>
            ))}
          </div>
        ))}
      </section>
    </div>
  );
}

function TeamColumn({ side, name, us, picks, bans, slot, data, pools }: { side: Side; name: string; us: boolean; picks: string[]; bans: string[]; slot?: { side: Side; kind: string }; data: Loaded; pools: import('../engine/pools').PlayerPool[] }) {
  const roles = assignRoles(data.league, picks, pools);
  const byRole = new Map<Role, string>();
  for (const [c, r] of roles) byRole.set(r, c);
  return (
    <section class={'panel team-col ' + side + (us ? ' is-us' : ' is-them')}>
      <div class="team-name">
        <span class={'slot-tag ' + side}>{side}</span> {name}
      </div>
      <div class="bans">
        {Array.from({ length: 5 }, (_, i) => (
          <span class={'ban ' + (bans[i] ? 'filled' : '') + (slot && slot.side === side && slot.kind === 'ban' && i === bans.length ? ' active' : '')}>{bans[i] ?? ''}</span>
        ))}
      </div>
      <div class="picks">
        {pools.map((p) => {
          const c = byRole.get(p.role);
          return (
            <div class={'pick ' + (c ? 'filled' : '')}>
              <span class="role">{ROLE_SHORT[p.role]}</span>
              <span class="player">{p.player.name}</span>
              <span class="champ">{c ?? ''}</span>
            </div>
          );
        })}
      </div>
      <div class="muted small order">Pick order: {picks.join(' → ') || '—'}</div>
    </section>
  );
}

function WinMeter({ p, usName, themName }: { p: number; usName: string; themName: string }) {
  return (
    <div class="win" title="Elo + player comfort + champion form, fitted on earlier games and tested on later ones (see Method).">
      <div class="win-labels small">
        <span>
          {usName} <b>{pct(p)}</b>
        </span>
        <span>
          <b>{pct(1 - p)}</b> {themName}
        </span>
      </div>
      <div class="win-bar">
        <i style={{ width: pct(p) }} />
      </div>
    </div>
  );
}
