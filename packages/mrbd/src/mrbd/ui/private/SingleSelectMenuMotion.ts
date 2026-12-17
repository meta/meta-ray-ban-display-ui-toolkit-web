/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the Apache License, Version 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import { useLayoutEffect, useRef, useState } from 'react';
import { BUTTON_HEIGHT, BUTTON_DEFAULT_CONTENT_SCALE } from './ButtonLayout';
import { SingleSelectMenuExpansionDirection, type SingleSelectMenuOption } from '../SingleSelectMenu.types';

export const SLOT_SIZE = BUTTON_HEIGHT;
export const OPTION_SCALE = BUTTON_DEFAULT_CONTENT_SCALE;
export const FADE_FRACTION = 0.4;
export const OPEN_DURATION_MS = 200;
export const CLOSE_DURATION_MS = 150;

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function revealGeometry(fraction: number): number {
  return clamp01((fraction - FADE_FRACTION) / (1 - FADE_FRACTION));
}

export function optionRevealOpacity(selected: boolean, geometry: number): number {
  return selected ? 1 : clamp01((geometry - 0.5) / 0.5);
}

export function revealDuration(target: 0 | 1, from: number): number {
  return Math.max(1, Math.floor((target === 1 ? OPEN_DURATION_MS : CLOSE_DURATION_MS) * Math.abs(target - from)));
}

export function resolvePopupPosition(
  anchor: Pick<DOMRectReadOnly, 'left' | 'right' | 'top'>,
  viewport: Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom'>,
  width: number,
  rtl: boolean,
  direction: SingleSelectMenuExpansionDirection,
): { x: number; y: number } | null {
  const { left, right, top, bottom } = viewport;
  if (width > right - left || SLOT_SIZE > bottom - top) return null;
  const start = anchor.left;
  const end = anchor.right - width;
  const preferLeft = direction === SingleSelectMenuExpansionDirection.END_TO_START ? rtl : !rtl;
  const preferred = preferLeft ? start : end;
  const alternate = preferLeft ? end : start;
  const fits = (x: number) => x >= left && x + width <= right;
  const x = direction === SingleSelectMenuExpansionDirection.AUTO && !fits(preferred) && fits(alternate)
    ? alternate
    : Math.min(Math.max(preferred, left), right - width);
  return { x, y: Math.min(Math.max(anchor.top, top), bottom - SLOT_SIZE) };
}

export function getApertureInsets(anchorLeft: number, anchorTop: number, width: number, geometry: number): number[] {
  const remaining = 1 - geometry;
  return [anchorTop, width - anchorLeft - SLOT_SIZE, -anchorTop, anchorLeft]
    .map(inset => Math.round(inset * remaining) || 0);
}

export function nextOptionIndex(current: number, count: number, step: -1 | 1, reverse: boolean): number {
  const next = current + (reverse ? -step : step);
  return next >= 0 && next < count ? next : current;
}

export function getSelectionDotIndex(
  options: readonly SingleSelectMenuOption[],
  selectedIndex: number,
  pressedIndices: ReadonlySet<number>,
  showSelectionDot: boolean,
): number {
  if (!showSelectionDot) return -1;
  for (const index of pressedIndices) {
    if (index !== selectedIndex && options[index]?.disabled !== true) return -1;
  }
  return selectedIndex;
}

/** Evaluates cubic-bezier(0.25, 0.46, 0.45, 0.94), including exact endpoints. */
export function easeOut(progress: number): number {
  if (progress <= 0 || progress >= 1) return clamp01(progress);
  let low = 0;
  let high = 1;
  for (let i = 0; i < 24; i += 1) {
    const t = (low + high) / 2;
    const inv = 1 - t;
    const x = 3 * inv * inv * t * 0.25 + 3 * inv * t * t * 0.45 + t * t * t;
    if (x < progress) low = t;
    else high = t;
  }
  const t = (low + high) / 2;
  const inv = 1 - t;
  return 3 * inv * inv * t * 0.46 + 3 * inv * t * t * 0.94 + t * t * t;
}

/** Keeps the outgoing and incoming selection continuous in either direction. */
export function useRevealScales(count: number, selectedIndex: number, geometry: number): number[] {
  const [scales, setScales] = useState(() => Array.from({ length: count }, (_, index) =>
    index === selectedIndex ? 1 + (OPTION_SCALE - 1) * geometry : OPTION_SCALE,
  ));
  const current = useRef(scales);
  const correction = useRef({ target: selectedIndex, outgoing: -1, capture: 0, scale: OPTION_SCALE });
  useLayoutEffect(() => {
    const state = correction.current;
    if (state.target !== selectedIndex) {
      state.outgoing = state.target;
      state.scale = current.current[state.target] ?? 1 + (OPTION_SCALE - 1) * geometry;
      state.capture = geometry;
      state.target = selectedIndex;
    }
    const capture = Math.min(0.999, Math.max(0.001, state.capture));
    const decay = state.outgoing === -1 ? 0 : clamp01(geometry * (1 - geometry) / (capture * (1 - capture)));
    if (decay === 0) state.outgoing = -1;
    const targetScale = 1 + (OPTION_SCALE - 1) * geometry;
    const next = Array.from({ length: count }, (_, index) => {
      if (index === selectedIndex) return targetScale + (OPTION_SCALE - targetScale) * decay;
      if (index === state.outgoing) return OPTION_SCALE + (state.scale - OPTION_SCALE) * decay;
      return OPTION_SCALE;
    });
    current.current = next;
    setScales(previous => previous.every((value, index) => value === next[index]) && previous.length === next.length ? previous : next);
  }, [count, geometry, selectedIndex]);
  return scales;
}
