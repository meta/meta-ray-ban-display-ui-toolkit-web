/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the Apache License, Version 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { InteractableBase } from '@wearables-ui-toolkit/foundation/base/InteractableBase';
import type { InteractionState } from '@wearables-ui-toolkit/foundation/base/Interactions';

it.each(['Enter', ' '])('disabled %s press preserves the disabled bit, releases normally, and never activates', key => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const states: InteractionState[] = [];
  const activate = vi.fn();
  const click = vi.fn();
  const longPress = vi.fn();
  const view = render(<InteractableBase disabled aria-label="Unavailable" onActivate={activate} onClick={click} onLongPress={longPress} onStateChange={(_, next) => states.push(next)} />);
  const target = screen.getByRole('button', { name: 'Unavailable' });
  act(() => target.focus());
  act(() => vi.advanceTimersByTime(1000));
  expect(states.at(-1)).toEqual({ state: 'focused', isDisabled: true });
  fireEvent.keyDown(target, { key });
  expect(states.at(-1)).toEqual({ state: 'pressed', isDisabled: true });
  fireEvent.keyDown(target, { key, repeat: true });
  expect(states.filter(state => state.state === 'pressed')).toHaveLength(1);
  fireEvent.keyUp(target, { key });
  act(() => vi.advanceTimersByTime(119));
  expect(states.at(-1)).toEqual({ state: 'pressed', isDisabled: true });
  act(() => vi.advanceTimersByTime(1));
  expect(states.at(-1)).toEqual({ state: 'focused', isDisabled: true });
  fireEvent.keyDown(target, { key });
  act(() => vi.advanceTimersByTime(600));
  fireEvent.keyUp(target, { key });
  fireEvent.click(target);
  expect(activate).not.toHaveBeenCalled();
  expect(click).not.toHaveBeenCalled();
  expect(longPress).not.toHaveBeenCalled();
  expect(states.at(-1)).toEqual({ state: 'focused', isDisabled: true });
  view.unmount();
  vi.useRealTimers();
});
