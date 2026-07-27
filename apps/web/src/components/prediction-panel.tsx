/**
 * The prediction panel.
 *
 * This is the screen the entire product exists to earn the right to show, and
 * the one design decision that matters is that it must be honest even when
 * honesty is less motivating.
 *
 * Three rules it follows that competitors' versions do not:
 *
 *   1. It shows a RANGE, never a point estimate. A learner told "you will score
 *      148" who scores 131 has been lied to. One told "most likely 148, but
 *      anywhere from 129 to 166" has been informed.
 *
 *   2. It SUPPRESSES itself when evidence is thin, and says why. A confident
 *      forecast built from no data is the easiest lie in this sector to tell,
 *      because it looks identical to a real one.
 *
 *   3. It pairs the present with the reachable future. Anxiety without a path is
 *      cruelty; a path without honest present state is a fantasy.
 */

export interface PredictionPanelProps {
  readonly available: boolean;
  readonly suppressedReason: string | null;
  readonly programName: string;
  readonly institutionName: string;
  readonly daysRemaining: number | null;
  readonly current: { p10: number; p50: number; p90: number; maxScore: number } | null;
  readonly admissionProbability: number | null;
  readonly plannedP50: number | null;
  readonly plannedAdmissionProbability: number | null;
  readonly historicalCutoff: number | null;
  readonly coverage: number;
  readonly topGains: readonly {
    conceptId: string;
    conceptName: string;
    subject: string;
    pointGain: number;
  }[];
}

export function PredictionPanel(props: PredictionPanelProps) {
  if (!props.available) {
    return <SuppressedPanel {...props} />;
  }

  const current = props.current!;
  const delta = props.plannedP50 !== null ? props.plannedP50 - current.p50 : null;

  return (
    <section className="card" aria-labelledby="prediction-heading">
      <header className="mb-6">
        <p className="label">{props.institutionName}</p>
        <h2 id="prediction-heading" className="text-lg font-semibold">
          {props.programName}
        </h2>
        {props.daysRemaining !== null && (
          <p className="mt-1 text-sm text-ink-muted">
            {props.daysRemaining === 0
              ? 'El examen es hoy.'
              : `Faltan ${props.daysRemaining} días.`}
          </p>
        )}
      </header>

      <div className="grid gap-8 sm:grid-cols-2">
        {/* ── Present ── */}
        <div>
          <p className="label mb-2">Si el examen fuera mañana</p>
          <p className="figure text-figure">
            {Math.round(current.p50)}
            <span className="text-figure-sm font-normal text-ink-faint"> / {current.maxScore}</span>
          </p>
          <p className="figure mt-1 text-sm text-ink-muted">
            Rango probable {Math.round(current.p10)} – {Math.round(current.p90)}
          </p>

          {props.admissionProbability !== null && (
            <p className="mt-4">
              <span className="label">Probabilidad de ingreso</span>
              <br />
              <span className="figure text-figure-sm">
                {(props.admissionProbability * 100).toFixed(0)}%
              </span>
            </p>
          )}

          {props.historicalCutoff !== null && (
            <p className="figure mt-2 text-sm text-ink-muted">
              Nota de corte histórica {Math.round(props.historicalCutoff)}
            </p>
          )}
        </div>

        {/* ── Reachable future ── */}
        {props.plannedP50 !== null && (
          <div className="border-t border-black/[0.08] pt-6 sm:border-l sm:border-t-0 sm:pl-8 sm:pt-0">
            <p className="label mb-2">Si completas tu plan</p>
            <p className="figure text-figure text-signal-strong">{Math.round(props.plannedP50)}</p>
            {delta !== null && delta > 0 && (
              <p className="figure mt-1 text-sm font-medium text-signal-strong">
                ▲ +{Math.round(delta)} puntos
              </p>
            )}
            {props.plannedAdmissionProbability !== null && (
              <p className="mt-4">
                <span className="label">Probabilidad de ingreso</span>
                <br />
                <span className="figure text-figure-sm text-signal-strong">
                  {(props.plannedAdmissionProbability * 100).toFixed(0)}%
                </span>
              </p>
            )}
          </div>
        )}
      </div>

      {props.topGains.length > 0 && (
        <div className="mt-8 border-t border-black/[0.08] pt-6">
          <p className="label mb-3">Lo que más te suma ahora</p>
          <ol className="space-y-2">
            {props.topGains.slice(0, 5).map((gain, index) => (
              <li key={gain.conceptId} className="flex items-baseline justify-between gap-4">
                <span className="text-sm">
                  <span className="text-ink-faint">{index + 1}.</span> {gain.conceptName}
                  <span className="ml-2 text-xs text-ink-faint">{gain.subject}</span>
                </span>
                <span className="figure whitespace-nowrap text-sm font-medium text-signal-strong">
                  +{gain.pointGain.toFixed(1)} pts
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}

      <CoverageNote coverage={props.coverage} />
    </section>
  );
}

function SuppressedPanel(props: PredictionPanelProps) {
  return (
    <section className="card" aria-labelledby="prediction-heading">
      <header className="mb-4">
        <p className="label">{props.institutionName}</p>
        <h2 id="prediction-heading" className="text-lg font-semibold">
          {props.programName}
        </h2>
      </header>

      <div className="rounded-lg bg-paper-sunken p-5">
        <p className="text-sm font-medium">Todavía no podemos darte un puntaje estimado.</p>
        <p className="mt-2 text-sm text-ink-muted">{props.suppressedReason}</p>
        <p className="mt-3 text-sm text-ink-muted">
          Preferimos no darte un número antes que darte uno inventado. Sigue practicando y aparecerá
          solo.
        </p>
      </div>

      {props.topGains.length > 0 && (
        <div className="mt-6">
          <p className="label mb-3">Mientras tanto, empieza por aquí</p>
          <ol className="space-y-2">
            {props.topGains.slice(0, 5).map((gain) => (
              <li key={gain.conceptId} className="text-sm">
                {gain.conceptName}
                <span className="ml-2 text-xs text-ink-faint">{gain.subject}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

/**
 * Coverage disclosure.
 *
 * Shown even when the forecast is available, because "we have measured 68% of
 * this exam" is materially different from "we have measured 97%" and the learner
 * is entitled to know which one is behind the number.
 */
function CoverageNote({ coverage }: { coverage: number }) {
  const pct = (coverage * 100).toFixed(0);
  return (
    <p className="mt-6 border-t border-black/[0.08] pt-4 text-xs text-ink-faint">
      Este pronóstico se basa en evidencia medida sobre el {pct}% de los conceptos del examen.
      {coverage < 0.85 && ' A medida que practiques más temas, el rango se hará más preciso.'}
    </p>
  );
}
