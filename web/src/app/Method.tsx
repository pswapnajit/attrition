import { useState } from 'preact/hooks';
import { evaluatePredictor, PredictorReport } from '../engine/evaluate';
import { DEFAULT_WEIGHTS } from '../engine/predict';
import { FearlessShift, fearlessShift } from '../engine/tendencies';
import { Loaded, pct } from './model';

const day = (t: number) => new Date(t).toISOString().slice(0, 10);

export function Method({ data }: { data: Loaded }) {
  const { league, win, cutoff } = data;
  const [bt, setBt] = useState<(PredictorReport & { ms: number }) | null>(null);
  const [shift, setShift] = useState<(FearlessShift[] & { ms?: number }) | null>(null);
  const [running, setRunning] = useState('');
  const test = league.games.filter((g) => Date.parse(g.started_at) >= cutoff);

  const runBacktest = () => {
    setRunning('bt');
    setTimeout(() => {
      const t = performance.now();
      const r = evaluatePredictor(league, test);
      setBt({ ...r, ms: Math.round(performance.now() - t) });
      setRunning('');
    }, 30);
  };
  const runShift = () => {
    setRunning('shift');
    setTimeout(() => {
      const all = [...league.byTeam.values()].flat();
      setShift(fearlessShift(league, all));
      setRunning('');
    }, 30);
  };

  return (
    <div class="method">
      <section class="panel">
        <h2>What Attrition answers</h2>
        <p>
          In Fearless Draft every champion picked in a series is gone for both teams in the games that follow. A team's best five-champion plan for game 1 is
          not available in game 3. Attrition asks: <b>whose comfort runs out first, and which picks make it run out faster for them?</b>
        </p>
        <ol class="steps">
          <li>
            <b>Pools.</b> For each player in the current roster, every champion they played in the last 400 days, weighted by recency (half-life 120 days).
            Roles come from the roster order and are repaired where it was wrong ({league.rolesRepaired} team-games were reassigned by fitting champion and
            player role habits).
          </li>
          <li>
            <b>Draft predictor.</b> For every ban and pick slot, a softmax over legal champions using the team's own pick and ban habits, league-wide meta
            presence, how well the champion fits an open role, the opponent's pools (for bans) and bans repeated across the series. Weights were tuned on
            earlier games by maximising the log-probability of what was actually drafted.
          </li>
          <li>
            <b>Series simulation.</b> Both teams draft every game with the predictor; picks are locked for the rest of the series. Repeated {200} times, this
            gives the chance that each champion is still open in each game and how much of each player's pool survives.
          </li>
          <li>
            <b>Plan.</b> Deny early = comfort picks in both teams' pools. Late bans = champions that make up most of what an opponent has left once the series
            is deep. Holds = our comfort picks the opponent rarely bans or plays. Every card says which games it is based on.
          </li>
          <li>
            <b>Win chance.</b> Logistic regression on Elo difference, player comfort on the drafted champions (log games in the last year) and champion form
            (recent win rate, shrunk to 50%).
          </li>
        </ol>
      </section>

      <div class="two">
        <section class="panel">
          <h2>Win model: held-out test</h2>
          <p class="muted small">
            Trained on {win.trainedOn} games before {day(cutoff)}; tested on {win.test.games} games after it. Features use only data from before each game.
          </p>
          <table class="shift">
            <thead>
              <tr>
                <th />
                <th class="num">Accuracy</th>
                <th class="num">Log loss</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Elo + comfort + form</td>
                <td class="num">{pct(win.test.accuracy, 1)}</td>
                <td class="num">{win.test.logLoss.toFixed(3)}</td>
              </tr>
              <tr>
                <td>Elo only</td>
                <td class="num">{pct(win.test.eloOnlyAccuracy, 1)}</td>
                <td class="num">{win.test.eloOnlyLogLoss.toFixed(3)}</td>
              </tr>
              <tr>
                <td>Blue-side base rate</td>
                <td class="num">–</td>
                <td class="num">{win.test.baseRateLogLoss.toFixed(3)}</td>
              </tr>
            </tbody>
          </table>
          <p class="small">
            Brier score {win.test.brier.toFixed(3)}. Weights: Elo {win.wElo.toFixed(2)}, comfort {win.wComfort.toFixed(3)}, form {win.wMeta.toFixed(3)}. Draft terms
            add a little over Elo; team strength still decides most games, and the board says so instead of overselling the draft.
          </p>
        </section>

        <section class="panel">
          <h2>Draft predictor: held-out test</h2>
          <p class="muted small">Replays every draft after {day(cutoff)} slot by slot and checks where the real action ranked among all legal champions.</p>
          {bt ? (
            <table class="shift">
              <tbody>
                <tr>
                  <td>Picks: real pick in top 1 / top 5</td>
                  <td class="num">
                    {pct(bt.pickTop1, 1)} / {pct(bt.pickTop5, 1)}
                  </td>
                </tr>
                <tr>
                  <td>Bans: real ban in top 1 / top 5</td>
                  <td class="num">
                    {pct(bt.banTop1, 1)} / {pct(bt.banTop5, 1)}
                  </td>
                </tr>
                <tr>
                  <td>Baseline: most-present meta champions, top 5</td>
                  <td class="num">{pct(bt.baselineTop5, 1)}</td>
                </tr>
                <tr>
                  <td>Legal champions per decision</td>
                  <td class="num">{bt.meanLegal.toFixed(0)}</td>
                </tr>
                <tr>
                  <td class="muted">Games · actions · time</td>
                  <td class="num muted">
                    {bt.games} · {bt.actions} · {(bt.ms / 1000).toFixed(1)} s
                  </td>
                </tr>
              </tbody>
            </table>
          ) : (
            <button onClick={runBacktest} disabled={running !== ''}>
              {running === 'bt' ? 'Replaying drafts…' : `Run backtest on ${test.length} games`}
            </button>
          )}
          <p class="muted small">
            Tuned weights: {Object.entries(DEFAULT_WEIGHTS)
              .map(([k, v]) => `${k} ${v}`)
              .join(' · ')}
          </p>
        </section>
      </div>

      <section class="panel">
        <h2>The effect it is built on</h2>
        <p class="muted small">Across every player-game in the data (players with 10+ games of history): how often the pick is one of their three most-played champions, by game number.</p>
        {shift ? (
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
              {shift.map((f) => (
                <tr>
                  <td>{f.bucket}</td>
                  <td class="num">{pct(f.top3, 1)}</td>
                  <td class="num">{pct(f.fresh, 1)}</td>
                  <td class="num muted">{f.picks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <button onClick={runShift} disabled={running !== ''}>
            {running === 'shift' ? 'Counting…' : 'Measure on this data'}
          </button>
        )}
      </section>

      <section class="panel">
        <h2>Limits</h2>
        <ul class="plain">
          <li>Pools only see official matches in this dataset. Scrim and solo-queue champions are invisible until they are played on stage.</li>
          <li>The simulation assumes a series goes the distance and that sides alternate. The draft board lets you set the real side each game.</li>
          <li>Player comfort is measured by games played, not by how well they played them.</li>
          <li>
            {data.source === 'grid'
              ? 'This view uses GRID series data served from this machine. The data stays local and is not published.'
              : 'This public demo runs on a fictional league generated by the project. Team and player names (other than the demo home team) are made up.'}
          </li>
        </ul>
      </section>
    </div>
  );
}
