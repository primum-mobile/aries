// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

/** Which chart the bottom pane's table belongs to: the active chart's name and
 * type, the same fields the status line shows (chart meta `statusFields`).
 * Read by the Speculum's quiet band title. */
export type SpeculumSource = Readonly<{ name?: string; kind?: string }>;

export const SpeculumSourceContext = React.createContext<SpeculumSource>({});
