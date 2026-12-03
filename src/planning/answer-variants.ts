/**
 * The both-ways runs — A fact that is not ours, computed both ways, never RANKED.
 *
 * Some facts a moment turns on are not ours to determine: do the shares qualify under §1202,
 * is the deal a reorganization, is part of the tender price pay, does a loss qualify under
 * §1244.
 */
import { isExerciseCostLine, lotLineRole, type LotLineRole } from "./exit-line-roles.js";
import { electionLastDay, lotTransferOf, mayBeEarlyTransferLot } from "../tax/equity-income.js";
import type { CostLine } from "./cost-lines.js";
import type { EngineEquityLot, EngineStatedAnswer } from "./engine-equity-lot.js";
import type { ProjectionInput, ProjectionMilestone } from "./projection-engine.js";
import type { Section1202Standing } from "../tax/section-1202.js";

export type AnswerQuestion =
  | "QSBS"
  | "REORG"
  | "PAY_PART"
  | "SECTION_1244"

  | "ELECTION_83B";

export interface AnswerQuestionRow {
  readonly question: AnswerQuestion;
  /** Where the person's answer is stored. */
  readonly on: "lot" | "line";

  readonly field: "qsbsAnswer" | "section1244Answer" | "reorgAnswer" | "payPartAnswer" | "election83b";

  readonly favourable: "YES" | "NO";

  readonly cautious: "YES" | "NO" | "HIGHER";

  readonly higher?: { readonly without: "YES" | "NO"; readonly unresolved: "YES" | "NO" };
  /** A reader taxes the answer. */
  readonly open: boolean;
  /**
   * The roles whose lines raise the question. ABSENT = `["SALE"]`. A lot-stored answer is
   * asked of every lot a line of these roles names.
   */
  readonly raisedBy?: readonly LotLineRole[];

  readonly raisesFor?: (lot: EngineEquityLot) => boolean;

  readonly windowClosesOn?: (lot: EngineEquityLot, lines: readonly CostLine[]) => string | null;
}

function election83bWindowClosesOn(lot: EngineEquityLot, lines: readonly CostLine[]): string | null {
  const exercise = lines.find((l) => l.equityLotId === lot.id && isExerciseCostLine(l));
  const month =
    exercise?.startsAtYear != null ? exercise.startsAtYear * 12 + (exercise.startsAtMonth ?? 1) - 1 : null;
  const transfer = lotTransferOf(lot, month);
  return transfer == null ? null : electionLastDay(transfer.raw, transfer.rawMonthOnly);
}

const RAISED_BY_DEFAULT: readonly LotLineRole[] = ["SALE"];

export const ANSWER_QUESTIONS: readonly AnswerQuestionRow[] = [

  { question: "QSBS", on: "lot", field: "qsbsAnswer", favourable: "YES", cautious: "NO", open: true, raisedBy: ["SALE", "INSTALLMENT"] },
  // A reorganization defers the gain (§368/§354): YES is the lower tax.
  { question: "REORG", on: "line", field: "reorgAnswer", favourable: "YES", cautious: "NO", open: true, raisedBy: ["BUYER_STOCK"] },

  { question: "PAY_PART", on: "line", field: "payPartAnswer", favourable: "NO", cautious: "HIGHER", higher: { without: "NO", unresolved: "YES" }, open: true, raisedBy: ["TENDER"] },
  // §1244 makes a loss ordinary (deductible beyond $3,000): YES is the lower tax.
  { question: "SECTION_1244", on: "lot", field: "section1244Answer", favourable: "YES", cautious: "NO", open: true, raisedBy: [] },

  {
    question: "ELECTION_83B",
    on: "lot",
    field: "election83b",
    favourable: "YES",
    cautious: "HIGHER",
    higher: { without: "NO", unresolved: "NO" },
    open: true,
    raisedBy: ["PAY_DELIVERED", "EXERCISE_COST", "SALE"],
    raisesFor: mayBeEarlyTransferLot,
    windowClosesOn: election83bWindowClosesOn,
  },
];

const rowOf = (q: AnswerQuestion): AnswerQuestionRow => ANSWER_QUESTIONS.find((r) => r.question === q)!;

/** The answer that is not `a`. */
const other = (a: "YES" | "NO"): "YES" | "NO" => (a === "YES" ? "NO" : "YES");

export type AnswerPicks = { readonly [Q in AnswerQuestion]?: "YES" | "NO" };

export interface AnswerPicked {
  readonly answerPicks?: AnswerPicks;
}

/** The pick resolved for `q` on a line or a lot, if any. */
export function answerPickOf(holder: object | null | undefined, q: AnswerQuestion): "YES" | "NO" | undefined {
  return (holder as AnswerPicked | null | undefined)?.answerPicks?.[q];
}

/** The answer the plan projects for a person's stated answer. */
export function projectedAnswer(
  q: AnswerQuestion,
  stated: EngineStatedAnswer | null | undefined,
  picked?: "YES" | "NO",
): "YES" | "NO" {
  const row = rowOf(q);
  if (stated === row.favourable) return row.favourable;
  if (row.cautious !== "HIGHER") return row.cautious;
  if (stated === "YES" || stated === "NO") return stated;
  return picked ?? row.higher!.unresolved;
}

export function shownAnswers(
  q: AnswerQuestion,
  stated: EngineStatedAnswer | null | undefined,
  windowClosed = false,
): ("YES" | "NO")[] {
  const row = rowOf(q);
  const notFavourable = other(row.favourable);
  if (windowClosed && stated !== row.favourable) return [notFavourable];
  return stated === notFavourable ? [notFavourable] : [row.favourable, notFavourable];
}

/** One question a row's lines raise, with the lots (or the lines) it is asked of. */
export interface RaisedQuestion {
  readonly question: AnswerQuestion;
  /** The lots the question is asked of (a lot-stored answer); empty for a line-stored one. */
  readonly lotIds: readonly string[];

  readonly lines: readonly CostLine[];
  /**
   * The person's answer — the lots' (or lines') own, `null` when they disagree or none is
   * given.
   */
  readonly stated: EngineStatedAnswer | null;
  readonly projected: "YES" | "NO";
  readonly shown: readonly ("YES" | "NO")[];
}

/**
 * The open questions a row's lines raise. QSBS: every line of a role the row raises it by that
 * names a lot on file raises it of that lot. Lots that answer differently are asked as one
 * question with no single answer (`stated: null` — both shown, the cautious one projected per
 * lot by the engine itself).
 */
export function answerQuestionsOfLines(
  lines: readonly CostLine[],
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,

  asOfDay?: string,
): RaisedQuestion[] {
  const out: RaisedQuestion[] = [];
  for (const row of ANSWER_QUESTIONS) {
    if (!row.open) continue;
    const raisedBy = row.raisedBy ?? RAISED_BY_DEFAULT;
    if (row.on === "line") {
      const raising = lines.filter((l) => {
        const role = l.equityLotId != null ? lotLineRole(l) : null;
        return role != null && raisedBy.includes(role);
      });
      if (raising.length === 0) continue;
      const answers = new Set(raising.map((l) => (l as unknown as Record<string, EngineStatedAnswer | null>)[row.field] ?? null));
      const stated = answers.size === 1 ? [...answers][0]! : null;
      const picks = new Set(raising.map((l) => answerPickOf(l, row.question)));
      const picked = picks.size === 1 ? [...picks][0] : undefined;
      out.push({
        question: row.question,
        lotIds: [],
        lines: raising,
        stated,
        projected: projectedAnswer(row.question, stated, picked),
        shown: shownAnswers(row.question, stated),
      });
      continue;
    }
    const lotIds = [
      ...new Set(
        lines
          .filter((l) => {
            if (l.equityLotId == null || lots?.[l.equityLotId] == null) return false;
            const role = lotLineRole(l);
            return role != null && raisedBy.includes(role) && (row.raisesFor?.(lots[l.equityLotId]!) ?? true);
          })
          .map((l) => l.equityLotId as string),
      ),
    ];
    if (lotIds.length === 0) continue;
    const answers = new Set(lotIds.map((id) => (lots![id] as unknown as Record<string, EngineStatedAnswer | null>)[row.field] ?? null));
    const stated = answers.size === 1 ? [...answers][0]! : null;

    const windowClosed =
      asOfDay != null &&
      row.windowClosesOn != null &&
      lotIds.every((id) => {
        const last = row.windowClosesOn!(lots![id]!, lines);
        return last != null && last < asOfDay;
      });

    const lotPicks = new Set(lotIds.map((id) => answerPickOf(lots![id], row.question)));
    const lotPicked = lotPicks.size === 1 ? [...lotPicks][0] : undefined;
    out.push({
      question: row.question,
      lotIds,
      lines: [],
      stated,
      projected: projectedAnswer(row.question, stated, lotPicked),
      shown: shownAnswers(row.question, stated, windowClosed),
    });
  }
  return out;
}

/**
 * THE §1244 Question, raised where a sale counts a loss. `lossLotIds` are the lots whose sale
 * facts count a loss — the engine's own `saleLossOf`, read by the caller — so a sale at a gain
 * never raises it. Lots that answer differently are asked as one question with no single
 * answer.
 */
export function section1244QuestionOf(
  lossLotIds: readonly (string | null)[],
  lots: Readonly<Record<string, EngineEquityLot>> | undefined,
): RaisedQuestion | null {
  const lotIds = [...new Set(lossLotIds.filter((id): id is string => id != null && lots?.[id] != null))];
  if (lotIds.length === 0) return null;
  const answers = new Set(lotIds.map((id) => lots![id]!.section1244Answer ?? null));
  const stated = answers.size === 1 ? [...answers][0]! : null;
  return {
    question: "SECTION_1244",
    lotIds,

    lines: [],
    stated,
    projected: projectedAnswer("SECTION_1244", stated),
    shown: shownAnswers("SECTION_1244", stated),
  };
}

/**
 * The input with one answer set — a new `ProjectionInput` whose named lots carry `answer` for
 * the question's field; every other fact is the same object. Run it with `runProjection`
 * exactly as the plan itself is run.
 */
export function inputWithAnswer(
  input: ProjectionInput,
  q: AnswerQuestion,
  lotIds: readonly string[],
  answer: "YES" | "NO",
  lines: readonly CostLine[] = [],
): ProjectionInput {
  const row = rowOf(q);
  if (!row.open) throw new Error(`The ${q} question is not open — its reader has not landed (ANSWER_QUESTIONS)`);

  const set = <T extends object>(h: T): T =>
    row.cautious === "HIGHER"
      ? { ...h, [row.field]: answer, answerPicks: { ...(h as AnswerPicked).answerPicks, [q]: answer } }
      : { ...h, [row.field]: answer };
  if (row.on === "line") return inputWithLines(input, lines, set);
  if (input.equityLots == null) return input;
  const lots: Record<string, EngineEquityLot> = { ...input.equityLots };
  for (const id of lotIds) {
    const lot = lots[id];
    if (lot != null) lots[id] = set(lot);
  }
  return { ...input, equityLots: lots };
}

function inputWithLines(
  input: ProjectionInput,
  lines: readonly CostLine[],
  edit: (l: CostLine) => CostLine,
): ProjectionInput {
  const targets = new Set(lines);
  if (targets.size === 0) return input;
  let changed = false;
  const milestones = input.milestones.map((ms) => {
    if (!ms.costLines.some((l) => targets.has(l))) return ms;
    changed = true;
    return { ...ms, costLines: ms.costLines.map((l) => (targets.has(l) ? edit(l) : l)) };
  });
  return changed ? { ...input, milestones } : input;
}

export function inputWithPick(
  input: ProjectionInput,
  q: AnswerQuestion,
  target: Pick<RaisedQuestion, "lotIds" | "lines">,
  pick: "YES" | "NO",
): ProjectionInput {
  const row = rowOf(q);
  const withPick = <T extends object>(h: T): T => ({ ...h, answerPicks: { ...(h as AnswerPicked).answerPicks, [q]: pick } });
  if (row.on === "line") return inputWithLines(input, target.lines, withPick);
  if (input.equityLots == null) return input;
  const lots: Record<string, EngineEquityLot> = { ...input.equityLots };
  for (const id of target.lotIds) {
    const lot = lots[id];
    if (lot != null) lots[id] = withPick(lot);
  }
  return { ...input, equityLots: lots };
}

/** A run's years, as the pick reads them. */
export type YearsTaxed = readonly { readonly year: number; readonly totalTax: number }[];

export function withHigherPicks(
  input: ProjectionInput,
  run: (i: ProjectionInput) => YearsTaxed,

  yearsOf: (ms: ProjectionMilestone, i: ProjectionInput, q: RaisedQuestion) => readonly number[],
  scope: (ms: ProjectionMilestone) => boolean = () => true,
): ProjectionInput {
  let out = input;
  for (let m = 0; m < input.milestones.length; m++) {
    if (!scope(input.milestones[m]!)) continue;
    // Read the row as resolved so far: its lines are the objects the next edit names.
    for (const raised of answerQuestionsOfLines(input.milestones[m]!.costLines, input.equityLots)) {
      const row = rowOf(raised.question);
      if (row.cautious !== "HIGHER" || raised.stated === row.favourable) continue;

      if (row.on === "lot" && (raised.stated === "YES" || raised.stated === "NO")) continue;
      const ms = out.milestones[m]!;
      const q = answerQuestionsOfLines(ms.costLines, out.equityLots).find((r) => r.question === raised.question)!;

      if (row.on === "lot" && q.lotIds.every((id) => answerPickOf(out.equityLots?.[id], q.question) != null)) continue;
      const years = new Set(yearsOf(ms, out, q));
      const taxOf = (answer: "YES" | "NO"): number =>
        run(inputWithAnswer(out, q.question, q.lotIds, answer, q.lines))
          .filter((y) => years.has(y.year))
          .reduce((s, y) => s + y.totalTax, 0);
      const yes = taxOf("YES");
      const no = taxOf("NO");
      const pick = yes > no ? "YES" : no > yes ? "NO" : row.higher!.without;
      out = inputWithPick(out, q.question, q, pick);
    }
  }
  return out;
}

/** Which date a variant moves the sale to. */
export type SaleDateVariantKind = "LONG_TERM" | "NEXT_SECTION_1202_TIER";

/** One variant of one sale: the same line, the same price, another month. */
export interface SaleDateVariant {
  readonly kind: SaleDateVariantKind;
  /** The line's index in its row. */
  readonly lineIndex: number;
  /** The day the variant's date is read from (`longTermFrom`, or the next tier's `from`). */
  readonly from: string;
  readonly year: number;
  /** 1–12: the first month whose FIRST day is on or after `from`. */
  readonly month: number;
  /** The next tier's exclusion, for a NEXT_SECTION_1202_TIER variant. */
  readonly pct?: number;
}

/**
 * The first month whose first day is on or after `day` (`YYYY-MM-DD`): the month itself on the
 * 1st, else the next.
 */
export function firstMonthOnOrAfter(day: string): { readonly year: number; readonly month: number } {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  if (Number(day.slice(8, 10)) === 1) return { year: y, month: m };
  return m === 12 ? { year: y + 1, month: 1 } : { year: y, month: m + 1 };
}

/**
 * A sale as the variants read it — the engine's own `SaleGain` facts (`saleFactsOfMilestone`).
 */
export interface SaleForVariants {
  readonly role: "SALE" | "TENDER" | "INSTALLMENT" | "BUYER_STOCK";
  readonly lineIndex: number;
  readonly acquiredOn: string | null;
  readonly longTerm: boolean;
  readonly longTermFrom: string | null;
  readonly standing: Pick<Section1202Standing, "nextTier">;
  /** The lot the line sells — its §1202 answer decides whether a next tier is a tier for it. */
  readonly lotId: string | null;

  readonly unvestedAtSale?: true;

  readonly laterSaleMonthIndex?: number;
}

/**
 * Which sales get a date run. Every `SALE` line with a known acquisition date: ONE run at the
 * first long-term month when it is short term on its stated month, and ONE at the next §1202
 * tier's first month when its lot has a next tier. A lot whose holder said its shares do NOT
 * qualify (QSBS `NO`) has no tier to wait for: the tier run would repeat the stated figure in
 * a later year, so it is not run. NEVER a `TENDER` line: the company sets that date. Two
 * variants that land on one month are one run.
 */
export function saleDateVariants(
  sales: readonly SaleForVariants[],
  lots?: Readonly<Record<string, Pick<EngineEquityLot, "qsbsAnswer">>>,
): SaleDateVariant[] {
  const out: SaleDateVariant[] = [];
  const clamped = new Set(sales.filter((s) => s.unvestedAtSale === true).map((s) => s.lineIndex));
  const crossesAt = new Map<number, number>();
  for (const s of sales) {
    if (s.laterSaleMonthIndex == null) continue;
    const prev = crossesAt.get(s.lineIndex);
    if (prev == null || s.laterSaleMonthIndex < prev) crossesAt.set(s.lineIndex, s.laterSaleMonthIndex);
  }
  const offered = (lineIndex: number, at: { readonly year: number; readonly month: number }): boolean => {
    if (clamped.has(lineIndex)) return false;
    const next = crossesAt.get(lineIndex);
    return next == null || at.year * 12 + (at.month - 1) < next;
  };

  const longTermFromOfLine = new Map<number, string>();
  for (const s of sales) {
    if (s.role !== "SALE" || s.acquiredOn == null || s.longTerm || s.longTermFrom == null) continue;
    const prev = longTermFromOfLine.get(s.lineIndex);
    if (prev == null || s.longTermFrom > prev) longTermFromOfLine.set(s.lineIndex, s.longTermFrom);
  }
  for (const s of sales) {
    if (s.role !== "SALE" || s.acquiredOn == null) continue;
    const lineFrom = longTermFromOfLine.get(s.lineIndex);
    if (lineFrom != null && !out.some((v) => v.kind === "LONG_TERM" && v.lineIndex === s.lineIndex) && offered(s.lineIndex, firstMonthOnOrAfter(lineFrom))) {
      out.push({ kind: "LONG_TERM", lineIndex: s.lineIndex, from: lineFrom, ...firstMonthOnOrAfter(lineFrom) });
    }
    const next = s.standing.nextTier;
    const saidNotQualified = s.lotId != null && lots?.[s.lotId]?.qsbsAnswer === "NO";
    if (next != null && !saidNotQualified) {
      const at = firstMonthOnOrAfter(next.from);
      if (!out.some((v) => v.lineIndex === s.lineIndex && v.year === at.year && v.month === at.month) && offered(s.lineIndex, at)) {
        out.push({ kind: "NEXT_SECTION_1202_TIER", lineIndex: s.lineIndex, from: next.from, pct: next.pct, ...at });
      }
    }
  }
  return out;
}

/**
 * The row with one line moved — the same line dated `year` / `month`; every other line and
 * fact is the same object. The row's base year is pinned first, so moving its earliest line
 * cannot move any other.
 */
export function milestoneWithLineMovedTo(
  ms: ProjectionMilestone,
  lineIndex: number,
  year: number,
  month: number,
): ProjectionMilestone {
  if (ms.costLines[lineIndex] == null) throw new Error(`No line ${lineIndex} on the row`);
  const baseYear = ms.triggerYear ?? (ms.costLines.length > 0 ? Math.min(...ms.costLines.map((l) => l.startsAtYear)) : null);
  return {
    ...ms,
    triggerYear: baseYear,
    costLines: ms.costLines.map((l, i) => (i === lineIndex ? { ...l, startsAtYear: year, startsAtMonth: month } : l)),
  };
}

/**
 * Whether any of `milestones` reads one of `lotIds` (a baseline that must be re-run per
 * answer).
 */
export function milestonesReadLots(milestones: readonly ProjectionMilestone[], lotIds: readonly string[]): boolean {
  const ids = new Set(lotIds);
  return milestones.some((m) => m.costLines.some((l) => l.equityLotId != null && ids.has(l.equityLotId)));
}
