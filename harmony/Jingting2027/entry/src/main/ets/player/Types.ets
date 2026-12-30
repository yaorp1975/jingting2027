/* 静听2027 鸿蒙版 — 公共数据类型（与 harmony-bridge.js 的协议字段一一对应） */

export interface PlayerEvent {
  ev: string;
  pos?: number;
  dur?: number;
  code?: number;
  reason?: string;
}

export interface RootInfo {
  name: string;
  path: string;
  primary: boolean;
}

export interface QuickInfo {
  name: string;
  path: string;
}

export interface InfoResult {
  hasPermission: boolean;
  platform: string;
  sdk: string;
  version: string;
  roots: RootInfo[];
  quick: QuickInfo[];
}

export interface DirEntry {
  name: string;
  path: string;
  type: string;
  format?: string;
  size?: number;
}

export interface ListDirResult {
  path?: string;
  name?: string;
  parent?: string | null;
  entries?: DirEntry[];
  error?: string;
}

export interface TrackInfo {
  path: string;
  url: string;
  dir: string;
  name: string;
  ext: string;
  format: string;
  size: number;
  title: string;
  artist: string;
  album: string;
  duration: number | null;
}

export interface ScanResult {
  tracks: TrackInfo[];
  lyrics: string[];
}

export interface LyricResult {
  path: string;
  text: string;
}

export interface ImportResult {
  imported: string[];
  rejected: number;
  cancelled: boolean;
}

export interface QueueTrack {
  path: string;
  title: string;
  artist: string;
}
