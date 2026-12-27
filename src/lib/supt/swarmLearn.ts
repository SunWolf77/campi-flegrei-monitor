/**
 * Harmonic lesson from the dominant swarm in the current catalog.
 *
 * The lesson is this swarm's own band mix (tremor / mixed / fracture proxy),
 * not a distant megaquake template. The tail is compared with that mix.
 * Outcomes are continuations of the count and of an already-observed shift.
 * They are not an eruption call and not a Civil Protection product.
 */

import type { FocusNodeId, QuakeEvent, SwarmAnalysis, SwarmCluster } from "@/lib/seismic/types";
import {
  vectorCorr,
  type BandVector,
} from "@/lib/supt/harmonic";

export type LessonPace = "fading" | "holding" | "rebuilding";

export type LessonCopy = { en: string; it: string };

export type SwarmOutcome = {
  id: LessonPace | "shifted";
  fit: "now" | "not-now";
  title: LessonCopy;
  detail: LessonCopy;
};

export function learnSwarm() {
  return null;
}
