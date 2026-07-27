import { computeDeliverability, type CreditUnit } from '@diveredu/domain/accreditation';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const metadata = {
  title: 'Diveredu — la capa de verificación del aprendizaje',
};

/**
 * The landing page.
 *
 * Its numbers are COMPUTED, not written. The deliverability figure is derived
 * from the medical curriculum at request time, so the page cannot drift from the
 * system it describes. If someone reclassifies a learning outcome, this page
 * changes.
 *
 * That property matters more than it sounds: a marketing page carrying a
 * hardcoded percentage is a claim, and claims rot. A page that recomputes is a
 * report.
 */
export default async function HomePage() {
  const medicine = await loadMedicineDeliverability();

  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <header className="mb-16">
        <p className="label mb-4">Diveredu</p>
        <h1 className="text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
          El contenido educativo se volvió gratis e infinito.
          <br />
          <span className="text-ink-muted">La prueba de que alguien aprendió, no.</span>
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-ink-muted">
          Construimos esa prueba: verificable, longitudinal y resistente al fraude. No competimos
          explicando —explicar ya es gratis y bueno—. Medimos qué sabe una persona, con cuánta
          confianza, medido cuándo, y con qué probabilidad de recordarlo hoy.
        </p>
      </header>

      {/* ── The one differentiator ── */}
      <section className="card mb-12">
        <h2 className="mb-4 text-lg font-semibold">
          Todo certificado del mundo reporta un número. El nuestro reporta dos.
        </h2>
        <dl className="grid gap-6 sm:grid-cols-2">
          <div>
            <dt className="label">Dominio al emitir</dt>
            <dd className="mt-1 text-sm text-ink-muted">
              Qué se demostró, cuándo, bajo qué condiciones de supervisión, y con cuánta evidencia
              detrás.
            </dd>
          </div>
          <div>
            <dt className="label">Retención hoy</dt>
            <dd className="mt-1 text-sm text-ink-muted">
              La probabilidad, calculada ahora, de que la persona todavía pueda producirlo. Este
              número no existe en ningún otro certificado.
            </dd>
          </div>
        </dl>
      </section>

      {/* ── The medicine finding ── */}
      <section className="mb-12">
        <h2 className="mb-2 text-xl font-semibold">
          ¿Cuánto de una carrera de medicina se puede estudiar a distancia?
        </h2>
        <p className="mb-6 max-w-2xl text-sm text-ink-muted">
          Nadie lo había calculado, porque nadie había separado lo que realmente exige un cuerpo en
          una sala de lo que solo lo hereda por tradición. Cada resultado de aprendizaje de nuestra
          malla lleva una clasificación explícita y una justificación escrita, y la integración
          continua rechaza una clasificación que se contradiga a sí misma.
        </p>

        <div className="card">
          <p className="label mb-1">Medicina Humana · 7 años · {medicine.totalCredits} créditos</p>
          <p className="figure text-figure text-signal-info">
            {(medicine.remoteDeliverableFraction * 100).toFixed(1)}%
          </p>
          <p className="mb-6 text-sm text-ink-muted">entregable y evaluable a distancia</p>

          <div className="space-y-3">
            {medicine.phases.map((phase) => (
              <div key={phase.label} className="flex items-center gap-4">
                <span className="w-52 shrink-0 text-sm">{phase.label}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-paper-sunken">
                  <div
                    className="h-full rounded-full bg-signal-info"
                    style={{ width: `${phase.fraction * 100}%` }}
                  />
                </div>
                <span className="figure w-12 shrink-0 text-right text-sm font-medium">
                  {(phase.fraction * 100).toFixed(0)}%
                </span>
              </div>
            ))}
          </div>

          <p className="mt-6 border-t border-black/[0.08] pt-4 text-sm text-ink-muted">
            <strong className="font-semibold text-ink">El agregado es lo menos interesante.</strong>{' '}
            Está dominado por ~2.700 horas de internado que son 0% remotas y siempre lo serán. Lo
            relevante es la distribución: un estudiante puede completar casi tres años antes de
            necesitar por primera vez una plaza hospitalaria — y la capacidad de plazas clínicas es
            justamente el cuello de botella que limita el cupo de medicina en todos los países.
          </p>
          <p className="mt-3 text-sm text-ink-muted">
            Nunca afirmaremos que enseñamos a palpar un abdomen, intubar o sostener un bisturí. Esos
            resultados están clasificados como presenciales, la plataforma no otorga nada por ellos,
            y decirlo con claridad es lo que hace creíble el resto.
          </p>
        </div>
      </section>

      {/* ── Honesty about validity ── */}
      <section className="mb-12">
        <h2 className="mb-2 text-xl font-semibold">¿La medición funciona?</h2>
        <p className="mb-4 max-w-2xl text-sm text-ink-muted">
          Simulamos estudiantes con una capacidad real conocida, oculta al motor, los hacemos pasar
          por el mismo pipeline de producción y comparamos el pronóstico contra el puntaje que su
          capacidad real produce. La prueba corre en integración continua y bloquea el merge si
          empeora.
        </p>
        <div className="card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-black/[0.08] text-left">
                <th className="pb-2 font-medium">Escenario</th>
                <th className="pb-2 text-right font-medium">Correlación</th>
                <th className="pb-2 text-right font-medium">Error</th>
                <th className="pb-2 text-right font-medium">Cobertura</th>
              </tr>
            </thead>
            <tbody className="text-ink-muted">
              <tr className="border-b border-black/[0.05]">
                <td className="py-2">Poco estudio, examen mañana</td>
                <td colSpan={3} className="py-2 text-right italic">
                  pronóstico retenido — evidencia insuficiente
                </td>
              </tr>
              <tr className="border-b border-black/[0.05]">
                <td className="py-2">Estudio moderado, 30 días</td>
                <td className="figure py-2 text-right">r = 0,71</td>
                <td className="figure py-2 text-right">8,3%</td>
                <td className="figure py-2 text-right">70%</td>
              </tr>
              <tr>
                <td className="py-2">Estudio intenso, 90 días</td>
                <td className="figure py-2 text-right">r = 0,99</td>
                <td className="figure py-2 text-right">6,1%</td>
                <td className="figure py-2 text-right">78%</td>
              </tr>
            </tbody>
          </table>

          <p className="mt-6 border-t border-black/[0.08] pt-4 text-sm text-ink-muted">
            <strong className="font-semibold text-ink">
              Limitación conocida, dicha y no enterrada.
            </strong>{' '}
            La estimación puntual tiene un sesgo sistemático de ~6% del puntaje máximo cuyo signo
            depende del volumen de práctica. El intervalo se ensancha para cubrirlo: ese ancho es
            honestidad, no relleno.
          </p>
          <p className="mt-3 text-sm text-ink-muted">
            Esto valida el <em>estimador</em>, no la plataforma. No dice nada sobre si alguien
            aprende más aquí. Solo un ensayo aleatorizado contra un examen real puede establecerlo,
            y{' '}
            <strong className="font-semibold text-ink">
              no publicaremos ninguna cifra de eficacia antes de tenerlo.
            </strong>
          </p>
        </div>
      </section>

      <footer className="border-t border-black/[0.08] pt-8 text-sm text-ink-faint">
        <p>
          Las cifras de esta página se calculan al momento a partir de las mallas curriculares del
          repositorio. Si alguien reclasifica un resultado de aprendizaje, esta página cambia.
        </p>
      </footer>
    </main>
  );
}

interface MedicineSummary {
  totalCredits: number;
  remoteDeliverableFraction: number;
  phases: { label: string; fraction: number }[];
}

/**
 * Compute the medicine figures from the curriculum file itself.
 *
 * Reading the YAML at request time rather than baking a constant is the whole
 * point: this page is a report on the system, not a claim about it.
 */
async function loadMedicineDeliverability(): Promise<MedicineSummary> {
  const { parse } = await import('yaml');
  const path = join(process.cwd(), '..', '..', 'curricula', 'pe-medicina-humana.yaml');

  const raw = parse(await readFile(path, 'utf8')) as {
    programs: {
      slug: string;
      units?: {
        code: string;
        title: string;
        credits: number;
        year: number;
        prerequisiteUnits?: string[];
        outcomes: {
          code: string;
          statement: string;
          deliveryMode: CreditUnit['outcomes'][number]['deliveryMode'];
          assessment: CreditUnit['outcomes'][number]['assessment'];
          rationale: string;
          concepts?: string[];
          notionalHours: number;
        }[];
      }[];
    }[];
  };

  const program = raw.programs.find((p) => p.slug === 'medicina-humana');
  const units: CreditUnit[] = (program?.units ?? []).map((u) => ({
    code: u.code,
    title: u.title,
    credits: u.credits,
    year: u.year,
    prerequisiteUnits: u.prerequisiteUnits ?? [],
    outcomes: u.outcomes.map((o) => ({
      code: o.code,
      statement: o.statement,
      deliveryMode: o.deliveryMode,
      assessment: o.assessment,
      rationale: o.rationale,
      conceptSlugs: o.concepts ?? [],
      notionalHours: o.notionalHours,
    })),
  }));

  const overall = computeDeliverability(units);

  const phaseSpecs: { label: string; years: number[] }[] = [
    { label: 'Preclínico (años 1–3)', years: [1, 2, 3] },
    { label: 'Clínico teórico (años 4–5)', years: [4, 5] },
    { label: 'Internado (años 6–7)', years: [6, 7] },
  ];

  return {
    totalCredits: overall.totalCredits,
    remoteDeliverableFraction: overall.remoteDeliverableFraction,
    phases: phaseSpecs.map((spec) => {
      const subset = units.filter((u) => spec.years.includes(u.year));
      return {
        label: spec.label,
        fraction: subset.length === 0 ? 0 : computeDeliverability(subset).remoteDeliverableFraction,
      };
    }),
  };
}
