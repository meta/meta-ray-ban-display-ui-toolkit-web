/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the Apache License, Version 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import { useState } from 'react';
import {
  SingleSelectMenu,
  type SingleSelectMenuOption,
} from '@wearables-ui-toolkit/mrbd';
import archiveFilled from '@wearables-ui-toolkit/icons/svg/archive__filled.svg';
import bellFilled from '@wearables-ui-toolkit/icons/svg/bell__filled.svg';
import bookmarkFilled from '@wearables-ui-toolkit/icons/svg/bookmark__filled.svg';
import heartActivityFilled from '@wearables-ui-toolkit/icons/svg/heartactivity__filled.svg';
import { DemoSection } from '../../components/DemoSection';
import { GalleryPage } from '../../components/GalleryPage';
import { GuidancePanel } from '../../components/GuidancePanel';

const OPTIONS: readonly SingleSelectMenuOption[] = [
  { icon: heartActivityFilled, label: 'Activity' },
  { icon: bookmarkFilled, label: 'Saved' },
  { icon: bellFilled, label: 'Alerts', disabled: true },
  { icon: archiveFilled, label: 'Archive' },
];

export function SingleSelectMenuPage() {
  const [selectedIndex, setSelectedIndex] = useState(0);

  return (
    <GalleryPage title="SingleSelectMenu">
      <DemoSection
        title="Selection menu"
        description="Activate the control to choose one option. Disabled options remain focusable but cannot be committed."
      >
        <SingleSelectMenu
          options={OPTIONS}
          selectedIndex={selectedIndex}
          onSelectionChange={setSelectedIndex}
        />
      </DemoSection>
      <GuidancePanel
        summary="SingleSelectMenu commits one choice from two to five icon options. It occupies one fixed slot when collapsed and expands without changing the layout."
        useWhen={
          <ul>
            <li>A setting or mode offers a small set of mutually exclusive choices.</li>
          </ul>
        }
        capabilities={
          <ul>
            <li>Accessible icon labels and an optional selection dot in the popup.</li>
            <li>Left and Right move focus between options. Up and Down dismiss without committing. If no other control takes focus, it returns to the trigger.</li>
            <li>Controlled or uncontrolled selection. Activate the trigger or call <code>show()</code> on its handle to open a menu with a selection.</li>
          </ul>
        }
        avoid={
          <ul>
            <li>Presenting commands instead of a committed choice; use a menu of actions instead.</li>
            <li>Offering more than five options or options that need visible text.</li>
          </ul>
        }
      />
    </GalleryPage>
  );
}
