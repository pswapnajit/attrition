export type Role = 'top' | 'jungle' | 'mid' | 'bot' | 'support';
export const ROLES: Role[] = ['top', 'jungle', 'mid', 'bot', 'support'];
export type Side = 'blue' | 'red';
export type Kind = 'ban' | 'pick';

export interface DraftAction {
  seq: number;
  kind: Kind;
  team_id: string;
  champion: string;
}

export interface Player {
  player_id: string;
  name: string;
  role: Role;
  champion: string;
}

export interface MacroEvent {
  t: number;
  kind: string;
  team_id: string;
  player_id: string;
  detail: string;
  x: number | null;
  y: number | null;
}

export interface Game {
  series_id: string;
  game_id: string;
  game_number: number;
  event: string;
  stage: string;
  league: string;
  started_at: string;
  patch: string;
  blue_id: string;
  blue_name: string;
  red_id: string;
  red_name: string;
  winner_id: string;
  draft: DraftAction[];
  blue_players: Player[];
  red_players: Player[];
  macro: MacroEvent[];
}

export interface Bundle {
  version: number;
  source: 'grid' | 'synthetic';
  games: Game[];
}
