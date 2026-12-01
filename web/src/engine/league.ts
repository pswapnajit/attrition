import type { Game, Player, Role, Side } from './types';
import { ROLES } from './types';

const DAY = 86_400_000;
const ROLE_INDEX: Record<Role, number> = { top: 0, jungle: 1, mid: 2, bot: 3, support: 4 };

export interface TeamInfo {
  id: string;
  name: string;
  games: number;
  lastPlayed: number;
  leagues: string[];
}

/** One team's view of one game. */
export interface TeamGame {
  game: Game;
  t: number; // epoch ms
  side: Side;
  teamId: string;
  oppId: string;
  won: boolean;
  players: Player[];
  oppPlayers: Player[];
  picks: string[]; // in draft order
  bans: string[];
  oppPicks: string[];
  oppBans: string[];
  /** All picks (both teams) from earlier games of the same series: locked by Fearless. */
  lockedBefore: string[];
}

export interface Series {
  id: string;
  games: Game[];
}

/** Read-only index over a set of games with the lookups every analysis needs. */
export class League {
  readonly games: Game[];
  readonly teams = new Map<string, TeamInfo>();
  readonly series = new Map<string, Series>();
  readonly byTeam = new Map<string, TeamGame[]>();
  readonly champions: string[];
  /** champion -> role -> times played in that role (league-wide) */
  readonly championRoles = new Map<string, Map<Role, number>>();
  readonly firstDate: number;
  readonly lastDate: number;

  /** Games whose roster order did not match roles and were repaired (see `repairRoles`). */
  rolesRepaired = 0;

  constructor(games: Game[]) {
    // Copy the player records: role repair rewrites them and must not touch the caller's data.
    this.games = games
      .map((g) => ({ ...g, blue_players: g.blue_players.map((p) => ({ ...p })), red_players: g.red_players.map((p) => ({ ...p })) }))
      .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
    for (const g of this.games) {
      const s = this.series.get(g.series_id) ?? { id: g.series_id, games: [] };
      s.games.push(g);
      this.series.set(g.series_id, s);
    }
    for (const s of this.series.values()) s.games.sort((a, b) => a.game_number - b.game_number);

    const champs = new Set<string>();
    for (const g of this.games) {
      const t = Date.parse(g.started_at);
      for (const side of ['blue', 'red'] as Side[]) {
        const id = side === 'blue' ? g.blue_id : g.red_id;
        const name = side === 'blue' ? g.blue_name : g.red_name;
        const info = this.teams.get(id) ?? { id, name, games: 0, lastPlayed: 0, leagues: [] };
        info.games += 1;
        if (t >= info.lastPlayed) {
          info.lastPlayed = t;
          info.name = name;
        }
        if (!info.leagues.includes(g.league)) info.leagues.push(g.league);
        this.teams.set(id, info);
      }
      for (const a of g.draft) champs.add(a.champion);
    }
    this.champions = [...champs].sort();
    this.repairRoles();

    for (const s of this.series.values()) {
      const locked: string[] = [];
      for (const g of s.games) {
        for (const side of ['blue', 'red'] as Side[]) {
          const teamId = side === 'blue' ? g.blue_id : g.red_id;
          const oppId = side === 'blue' ? g.red_id : g.blue_id;
          const tg: TeamGame = {
            game: g,
            t: Date.parse(g.started_at),
            side,
            teamId,
            oppId,
            won: g.winner_id === teamId,
            players: side === 'blue' ? g.blue_players : g.red_players,
            oppPlayers: side === 'blue' ? g.red_players : g.blue_players,
            picks: g.draft.filter((a) => a.kind === 'pick' && a.team_id === teamId).map((a) => a.champion),
            bans: g.draft.filter((a) => a.kind === 'ban' && a.team_id === teamId).map((a) => a.champion),
            oppPicks: g.draft.filter((a) => a.kind === 'pick' && a.team_id === oppId).map((a) => a.champion),
            oppBans: g.draft.filter((a) => a.kind === 'ban' && a.team_id === oppId).map((a) => a.champion),
            lockedBefore: [...locked],
          };
          const list = this.byTeam.get(teamId) ?? [];
          list.push(tg);
          this.byTeam.set(teamId, list);
        }
        locked.push(...g.draft.filter((a) => a.kind === 'pick').map((a) => a.champion));
      }
    }
    for (const list of this.byTeam.values()) list.sort((a, b) => a.t - b.t);
    this.firstDate = this.games.length ? Date.parse(this.games[0].started_at) : 0;
    this.lastDate = this.games.length ? Date.parse(this.games[this.games.length - 1].started_at) : 0;
  }

  /**
   * GRID lists each team's players in role order (top, jungle, mid, bot, support) for most
   * teams, but not all. Repair it: learn a champion -> role prior from the roster order, learn
   * each player's role from the champions they play, then give every team in every game the
   * role assignment that best fits both. Two passes are enough to converge.
   */
  private repairRoles() {
    const countRoles = () => {
      this.championRoles.clear();
      this.roleProbCache.clear();
      for (const g of this.games)
        for (const p of [...g.blue_players, ...g.red_players]) {
          const m = this.championRoles.get(p.champion) ?? new Map<Role, number>();
          m.set(p.role, (m.get(p.role) ?? 0) + 1);
          this.championRoles.set(p.champion, m);
        }
    };
    const perms = permutations(ROLES);
    let changed = 0;
    for (let pass = 0; pass < 2; pass++) {
      countRoles();
      const playerRoles = new Map<string, Map<Role, number>>();
      for (const g of this.games)
        for (const p of [...g.blue_players, ...g.red_players]) {
          const m = playerRoles.get(p.player_id) ?? new Map<Role, number>();
          for (const r of ROLES) m.set(r, (m.get(r) ?? 0) + this.roleProb(p.champion, r));
          playerRoles.set(p.player_id, m);
        }
      const playerShare = (id: string, r: Role) => {
        const m = playerRoles.get(id)!;
        let tot = 0;
        for (const v of m.values()) tot += v;
        return ((m.get(r) ?? 0) + 0.2) / (tot + 1);
      };
      changed = 0;
      for (const g of this.games)
        for (const team of [g.blue_players, g.red_players]) {
          if (team.length !== 5) continue;
          let best = perms[0];
          let bestScore = -Infinity;
          for (const perm of perms) {
            let s = 0;
            for (let i = 0; i < 5; i++) s += Math.log(this.roleProb(team[i].champion, perm[i])) + 2 * Math.log(playerShare(team[i].player_id, perm[i]));
            if (s > bestScore) {
              bestScore = s;
              best = perm;
            }
          }
          if (best.some((r, i) => team[i].role !== r)) changed++;
          team.forEach((p, i) => (p.role = best[i]));
          team.sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role));
        }
    }
    countRoles();
    this.rolesRepaired = changed;
  }

  teamGames(teamId: string, asOf = Infinity): TeamGame[] {
    return (this.byTeam.get(teamId) ?? []).filter((g) => g.t < asOf);
  }

  /** The team's most recent five, in role order. */
  roster(teamId: string, asOf = Infinity): Player[] {
    const games = this.teamGames(teamId, asOf);
    const last = games[games.length - 1];
    if (!last) return [];
    return ROLES.map((r) => last.players.find((p) => p.role === r)).filter((p): p is Player => !!p);
  }

  /** Probability that `champ` is played in `role`, league-wide (Laplace-smoothed). */
  roleProb(champ: string, role: Role): number {
    let row = this.roleProbCache.get(champ);
    if (!row) {
      const m = this.championRoles.get(champ);
      let total = 0;
      if (m) for (const v of m.values()) total += v;
      row = ROLES.map((r) => (m ? ((m.get(r) ?? 0) + 0.02) / (total + 0.1) : 0.2));
      this.roleProbCache.set(champ, row);
    }
    return row[ROLE_INDEX[role]];
  }
  private roleProbCache = new Map<string, number[]>();

  /** Most common role of a champion. */
  mainRole(champ: string): Role | undefined {
    const m = this.championRoles.get(champ);
    if (!m) return undefined;
    return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  }

  /** Teams sorted by most recently active. */
  activeTeams(): TeamInfo[] {
    return [...this.teams.values()].sort((a, b) => b.lastPlayed - a.lastPlayed || b.games - a.games);
  }
}

/** Exponential recency weight: 1 for a game on `asOf`, 0.5 after `halfLifeDays`. */
export function recency(t: number, asOf: number, halfLifeDays: number): number {
  const age = Math.max(0, (asOf - t) / DAY);
  return Math.pow(0.5, age / halfLifeDays);
}

export const DAY_MS = DAY;

function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
}
