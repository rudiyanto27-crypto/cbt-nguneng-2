import type { ThemePresetId } from '../types';

export interface ThemePreset {
  id: ThemePresetId;
  label: string;
  swatchClass: string;
  primaryBg: string;
  primaryBgHover: string;
  primaryText: string;
  selectedCard: string;
  softIconBox: string;
  focusBorder: string;
}

export const THEME_PRESETS: Record<ThemePresetId, ThemePreset> = {
  blue: {
    id: 'blue',
    label: 'Navy Akademik',
    swatchClass: 'bg-[#0F2A56]',
    primaryBg: 'bg-[#0F2A56]',
    primaryBgHover: 'hover:bg-[#16376E]',
    primaryText: 'text-blue-700',
    selectedCard: 'border-blue-700 bg-blue-50/40',
    softIconBox: 'bg-blue-50 text-blue-700',
    focusBorder: 'focus:border-blue-700 focus:ring-blue-700/15',
  },
  emerald: {
    id: 'emerald',
    label: 'Hijau Sekolah',
    swatchClass: 'bg-emerald-700',
    primaryBg: 'bg-emerald-700',
    primaryBgHover: 'hover:bg-emerald-800',
    primaryText: 'text-emerald-700',
    selectedCard: 'border-emerald-700 bg-emerald-50/40',
    softIconBox: 'bg-emerald-50 text-emerald-700',
    focusBorder: 'focus:border-emerald-700 focus:ring-emerald-700/15',
  },
  rose: {
    id: 'rose',
    label: 'Merah Nusantara',
    swatchClass: 'bg-rose-700',
    primaryBg: 'bg-rose-700',
    primaryBgHover: 'hover:bg-rose-800',
    primaryText: 'text-rose-700',
    selectedCard: 'border-rose-700 bg-rose-50/40',
    softIconBox: 'bg-rose-50 text-rose-700',
    focusBorder: 'focus:border-rose-700 focus:ring-rose-700/15',
  },
  indigo: {
    id: 'indigo',
    label: 'Ungu Cendekia',
    swatchClass: 'bg-indigo-700',
    primaryBg: 'bg-indigo-700',
    primaryBgHover: 'hover:bg-indigo-800',
    primaryText: 'text-indigo-700',
    selectedCard: 'border-indigo-700 bg-indigo-50/40',
    softIconBox: 'bg-indigo-50 text-indigo-700',
    focusBorder: 'focus:border-indigo-700 focus:ring-indigo-700/15',
  },
  amber: {
    id: 'amber',
    label: 'Kuning Emas',
    swatchClass: 'bg-amber-600',
    primaryBg: 'bg-amber-600',
    primaryBgHover: 'hover:bg-amber-700',
    primaryText: 'text-amber-700',
    selectedCard: 'border-amber-600 bg-amber-50/40',
    softIconBox: 'bg-amber-50 text-amber-700',
    focusBorder: 'focus:border-amber-600 focus:ring-amber-600/15',
  },
  slate: {
    id: 'slate',
    label: 'Hitam Klasik',
    swatchClass: 'bg-slate-900',
    primaryBg: 'bg-slate-900',
    primaryBgHover: 'hover:bg-slate-800',
    primaryText: 'text-slate-900',
    selectedCard: 'border-slate-900 bg-slate-100/60',
    softIconBox: 'bg-slate-100 text-slate-900',
    focusBorder: 'focus:border-slate-900 focus:ring-slate-900/15',
  },
};

export function getThemePreset(id?: ThemePresetId): ThemePreset {
  if (id && id in THEME_PRESETS) {
    return THEME_PRESETS[id];
  }
  return THEME_PRESETS.blue;
}
