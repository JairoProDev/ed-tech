# DIVEREDU — BLUEPRINT DE CONSTRUCCIÓN

## La capa de verificación de aprendizaje del mundo

### Documento maestro de arquitectura, producto y estrategia · 27 de julio de 2026

> **Cómo usar este archivo:** está escrito para dos lectores. El fundador (secciones 1–5, 12–16) y un agente de código autónomo (secciones 6–11). Las secciones 6–11 son especificación ejecutable: esquemas, algoritmos, contratos de API y criterios de aceptación. Están escritas para que Claude Code pueda construir sin ambigüedad.

---

# PARTE I — LA TESIS

## 1. LA TESIS EN UNA FRASE

> **El contenido educativo se volvió gratis e infinito. La prueba de que alguien aprendió, no. Diveredu construye esa prueba, y la convierte en la infraestructura sobre la que corre la educación del mundo.**

## 2. POR QUÉ ESTA ES LA DISRUPCIÓN QUE FALTA

Cada industria grande tuvo un momento en el que apareció una **capa de infraestructura de confianza** que todos terminaron usando:

| Industria     | El problema antes                                                  | La capa que ganó  | Qué hizo realmente                                      |
| ------------- | ------------------------------------------------------------------ | ----------------- | ------------------------------------------------------- |
| Pagos         | Cada comercio integraba bancos uno por uno                         | **Stripe**        | Una API que resuelve confianza + liquidación            |
| Comercio      | Cada vendedor construía su tienda y su logística                   | **Amazon**        | Confianza en entrega + descubrimiento                   |
| Información   | La web era un caos sin ranking                                     | **Google**        | Confianza en relevancia                                 |
| Video         | Distribuir video era caro y fragmentado                            | **YouTube**       | Alojamiento + descubrimiento + monetización del creador |
| Mensajería    | Cada telco su propio SMS                                           | **WhatsApp**      | Interoperabilidad universal gratis                      |
| Diseño        | Necesitabas Adobe y saber usarlo                                   | **Canva**         | Templates + capacidad para no expertos                  |
| **Educación** | **Cada institución certifica a su manera y nadie confía en nadie** | **??? — VACANTE** | **???**                                                 |

**La respuesta que falta:** la capa que dice, de forma verificable, criptográfica, longitudinal y resistente a fraude, **qué sabe una persona específica, con qué nivel de confianza, medido cuándo, y con qué probabilidad de recordarlo hoy.**

Le pondremos nombre: **Proof of Learning (PoL)**.

## 3. POR QUÉ AHORA — LOS 6 DESBLOQUEOS

Esto no se pudo construir antes de 2025. Ahora sí. Seis cosas cambiaron simultáneamente:

1. **El contenido tiene costo marginal cero.** Duolingo publicó 20,500 unidades de curso en un trimestre con IA. Ya no necesitas ejércitos de productores. El cuello de botella se movió de _producir_ a _validar_.

2. **La explicación se comoditizó.** ChatGPT Study Mode y Gemini Guided Learning son gratis y buenos. Competir en explicación es suicidio; construir **sobre** la explicación gratuita es apalancamiento.

3. **La evidencia científica llegó.** Ahora sabemos con RCTs que la IA irrestricta **daña** el aprendizaje no asistido (-17%, Bastani et al. 2025), y que la IA socrática + pares lo **maximiza**. Antes era opinión. Ahora es diseño de producto respaldado.

4. **Los estándares de credenciales verificables se estabilizaron.** Open Badges 3.0 y W3C Verifiable Credentials están en producción. La firma criptográfica permite verificar sin contactar al emisor. La tubería existe; falta el contenido de confianza que circule por ella.

5. **El mercado de credenciales está desesperado.** 85% de empleadores dicen contratar por habilidades; 0.14% de las contrataciones nuevas fueron de gente sin título. La demanda existe y no tiene oferta.

6. **El capital se retiró del sector.** El VC edtech cayó 89%. Eso significa: menos competidores financiados, valuaciones sanas, y una ventana de 3–4 años para construir sin que alguien te copie con USD 200M.

## 4. LA ESTRATEGIA DE ENTRADA: POR QUÉ EL EXAMEN DE ADMISIÓN ES EL WEDGE PERFECTO

Amazon empezó con libros. Facebook con Harvard. Stripe con desarrolladores. **Diveredu empieza con postulantes preuniversitarios.**

No por humildad. Por seis razones técnicas:

| #   | Razón                                              | Por qué importa                                                                                                                                                                                                                           |
| --- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Existe un ground truth externo e incorruptible** | El examen real ocurre en una fecha fija, lo administra un tercero, y produce un resultado binario y público. Es el conjunto de validación perfecto para calibrar todo tu sistema de medición. Ninguna otra vertical educativa te da esto. |
| 2   | **El formato es 100% modelable**                   | Opción múltiple de 5 alternativas, contenido "casi memorístico" según los estudios sobre admisión en universidades nacionales peruanas. Esto es IRT puro. Es el caso ideal de psicometría computacional.                                  |
| 3   | **El temario ya está estructurado y es público**   | Las universidades publican grupos, cursos, temas y subtemas. No inventas currículo: lo digitalizas.                                                                                                                                       |
| 4   | **Willingness to pay demostrada y alta**           | S/200/mes por academia durante ~3 años ≈ S/7,200 de gasto de vida. No tienes que educar al mercado sobre pagar.                                                                                                                           |
| 5   | **Dolor agudo con deadline**                       | Fecha de examen fija, competencia por vacantes escasas (20–25% de ingreso), consecuencia de vida. La urgencia hace innecesario el marketing sofisticado.                                                                                  |
| 6   | **Contenido comunitario ya existe en físico**      | Los estudiantes tienen miles de fichas, exámenes anteriores y ejercicios. Solo hay que digitalizarlos. Cold start resuelto.                                                                                                               |

**Y lo más importante:** el motor que construyes para "¿este estudiante domina ecuaciones cuadráticas?" es **exactamente el mismo motor** que responde "¿este profesional domina normas contables NIIF?" o "¿este candidato domina SQL?". El wedge es un nicho. La máquina es universal.

## 5. LA ARQUITECTURA DE VALOR — 4 CAPAS

```
┌──────────────────────────────────────────────────────────────────┐
│  CAPA 4 · CREDENCIAL          "Yo pruebo que sabes"              │
│  Certificados dinámicos, verificables, con vida media            │
│  → Monetiza: instituciones, empleadores, universidades           │
│  → FOSO: red de aceptación + reputación acumulada                │
├──────────────────────────────────────────────────────────────────┤
│  CAPA 3 · MEDICIÓN            "Yo sé qué sabes"                  │
│  Grafo de conceptos + banco de ítems calibrado + motor de dominio│
│  → Monetiza: suscripción premium, licencias B2B                  │
│  → FOSO: datos longitudinales de millones de respuestas          │
├──────────────────────────────────────────────────────────────────┤
│  CAPA 2 · MERCADO DE CREADORES "Yo pago a quien enseña mejor"   │
│  Pago por contribución causal medida, no por views               │
│  → Monetiza: comisión sobre revenue share                        │
│  → FOSO: los mejores profesores no se van si ganan más aquí      │
├──────────────────────────────────────────────────────────────────┤
│  CAPA 1 · CONTENIDO           "Contenido de todos, gratis"       │
│  Videos, ejercicios y explicaciones de comunidad + IA            │
│  → Monetiza: publicidad (Publicadis)                             │
│  → FOSO: ninguno. Es commodity. Y está bien: es el imán.        │
└──────────────────────────────────────────────────────────────────┘
```

⚠️ **La mayoría de las edtech construyen solo la capa 1 y mueren.** Diveredu usa la capa 1 como imán gratuito y construye su foso en las capas 3 y 4.

---

# PARTE II — LOS 9 PRIMITIVOS DEL SISTEMA

Todo Diveredu se reduce a nueve objetos. Si estos nueve están bien diseñados, el resto es interfaz.

## PRIMITIVO 1 — El Grafo de Conceptos (Concept Graph)

**Qué es:** un grafo dirigido acíclico donde cada nodo es la unidad mínima de conocimiento evaluable y cada arista es una relación de prerequisito.

**Por qué es el primitivo #1:** porque hace que expandirse de la UNSAAC a 143 universidades a LatAm a "cualquier tema" sea un **cambio de configuración, no una reconstrucción de contenido**.

```
Concepto: "ecuaciones-cuadraticas"
├── prerequisitos: [ecuaciones-lineales, factorizacion, radicales]
├── conduce-a: [funciones-cuadraticas, sistemas-no-lineales, inecuaciones]
├── dificultad-base: 0.42 (calibrada, no asignada a mano)
├── tiempo-medio-de-dominio: 47 minutos
└── usado-en:
    ├── UNSAAC / Grupo A / Matemática / Álgebra
    ├── UNSAAC / Grupo C / Matemática / Álgebra
    ├── UNSA   / Ingenierías / Matemática
    ├── UNMSM  / Área A / Matemática
    ├── Colegio / 3ro secundaria / Álgebra
    └── Certificación / Fundamentos de Álgebra
```

**Regla de oro:** un concepto se escribe **una vez** y se referencia N veces. El currículo de una universidad es una _vista_ sobre el grafo, no una copia.

## PRIMITIVO 2 — El Banco de Ítems Calibrado (Item Bank)

**Qué es:** cada pregunta con parámetros psicométricos **aprendidos de datos reales**, no asignados por un humano.

Cada ítem tiene:

- `dificultad (b)`: en qué nivel de habilidad tiene 50% de probabilidad de acierto
- `discriminación (a)`: qué tan bien separa a los que saben de los que no
- `adivinanza (c)`: probabilidad de acertar por azar (≈0.20 en 5 alternativas)
- `analítica de distractores`: qué alternativa incorrecta elige cada perfil de error

🎯 **Esto es lo que ninguna plataforma comunitaria tiene.** Quizlet y Brainly tienen millones de preguntas sin calibrar. Una pregunta calibrada vale 100 sin calibrar.

**Efecto secundario poderoso:** la analítica de distractores te dice **qué error conceptual específico** cometió el estudiante. No "falló ecuaciones cuadráticas" sino "confundió el signo del discriminante" — y eso te permite recomendar la explicación exacta que corrige ese error exacto.

## PRIMITIVO 3 — El Registro de Evidencia (Evidence Ledger)

**Qué es:** un log inmutable, append-only, de cada interacción evaluativa de cada usuario.

Cada registro captura:

```
usuario · ítem · concepto · respuesta · correcto · tiempo_ms · confianza_declarada
contexto (práctica | simulacro | examen supervisado) · dispositivo · timestamp
señales_antifraude (patrón de tiempo, cambio de foco de ventana, velocidad atípica)
```

**Por qué es un primitivo separado y no una tabla más:** porque **este log ES el producto**. La credencial, la ruta adaptativa, el pago al creador y la analítica institucional se derivan todos de aquí. Si el log es confiable, todo lo demás es confiable. Si el log es corrupto, no tienes nada que vender.

**Regla:** el ledger nunca se actualiza ni se borra. Solo se agrega. Las correcciones son registros nuevos que anulan a los anteriores.

## PRIMITIVO 4 — El Estado de Dominio (Mastery State)

**Qué es:** por cada par (usuario, concepto), una estimación probabilística actualizada:

```
mastery:       0.87   ← probabilidad de dominio
confianza:     0.91   ← qué tan seguros estamos de esa estimación
estabilidad:   12.4   ← días hasta que la retención caiga a 90%
recuperabilidad: 0.71 ← probabilidad de recordarlo AHORA
ultima_medicion: 2026-07-14
proxima_revision: 2026-07-29
```

⚠️ **La distinción crítica: `mastery` ≠ `recuperabilidad`.** Puedes haber dominado algo hace 6 meses (mastery alto) y no recordarlo hoy (recuperabilidad baja). **Todos los certificados del mundo reportan mastery del pasado. Ninguno reporta recuperabilidad presente.** Ese es el hueco.

## PRIMITIVO 5 — El Motor de Programación (Scheduler)

**Qué es:** decide qué ve el estudiante en el siguiente minuto.

Optimiza contra un objetivo poco común: **no "que aprenda ahora" sino "que su recuperabilidad sea máxima el día del examen"**.

Anki y Duolingo optimizan retención indefinida. Diveredu optimiza un **pico en una fecha objetivo**. Es una función objetivo distinta y produce un calendario distinto: conceptos que se repasan más cerca del examen, conceptos que se pueden dejar decaer porque valen pocos puntos, y una curva de intensidad que sube hacia la fecha.

## PRIMITIVO 6 — El Tutor Socrático Restringido

**Qué es:** un asistente de IA **arquitectónicamente incapaz** de dar la respuesta final.

No por prompt. Por arquitectura: el modelo que atiende al estudiante **nunca recibe la clave de respuesta en su contexto**. Recibe el ítem, el estado de dominio del estudiante, el historial de errores, y una jerarquía de pistas pregeneradas. No puede filtrar lo que no tiene.

🎯 **Este es el diferenciador científicamente respaldado más fuerte del producto.** Todo el mercado va en dirección contraria. Los datos dicen que están dañando a sus usuarios.

## PRIMITIVO 7 — El Mercado de Creadores con Pago Causal

**Qué es:** los profesores cobran por **contribución causal medida al aprendizaje**, no por views.

Se mide con un experimento continuo: cuando dos o más explicaciones cubren el mismo concepto y el estudiante está en un estado de dominio comparable, el sistema **asigna aleatoriamente** cuál mostrar. Después mide dominio. La diferencia es el valor agregado del profesor.

Esto es literalmente A/B testing de pedagogía a escala industrial, corriendo permanentemente dentro del producto.

⚠️ **Es el foso más difícil de copiar del sistema**, porque requiere volumen de usuarios para tener potencia estadística. Un competidor nuevo no puede replicarlo sin usuarios, y no consigue usuarios sin los mejores profesores, y no consigue los mejores profesores sin poder pagarles mejor.

## PRIMITIVO 8 — La Credencial Dinámica (Living Credential)

**Qué es:** una credencial verificable que **cambia con el tiempo** y reporta decaimiento.

```
┌─────────────────────────────────────────────────────────┐
│  DIVEREDU · CREDENCIAL VERIFICABLE                       │
│  Álgebra — Nivel Avanzado                                │
│                                                           │
│  Dominio verificado:            91%                       │
│  Retención estimada HOY:        78%  ↓ decayendo         │
│  Última medición:               hace 34 días             │
│  Evidencia acumulada:           1,847 ítems, 62 sesiones │
│  Ítems bajo supervisión:        340 (18%)                │
│  Percentil (cohorte UNSAAC-A):  94                       │
│  Índice de integridad:          0.98                      │
│  Firma:                         Open Badges 3.0 / W3C VC │
│                                                           │
│  [Reverificar ahora — 12 min]                            │
└─────────────────────────────────────────────────────────┘
```

**Por qué esto cambia todo:** ataca directamente el problema que motivó la idea — gente que se gradúa y no sabe nada. Un título tradicional dice "aprobó en 2019". Una credencial Diveredu dice "sabía 91% en junio, hoy retiene 78%, reverifica si quieres el número de hoy".

**Ningún empleador del mundo tiene esto hoy. Ninguna universidad puede darlo. Es un producto nuevo, no una versión mejor de uno existente.**

## PRIMITIVO 9 — El Motor de Integridad (Integrity Engine)

**Qué es:** el sistema que hace que la credencial valga algo.

Si un certificado Diveredu se puede falsificar, todo el edificio se cae. La credibilidad es el activo.

Señales que monitorea:

- **Tiempo por ítem vs. tiempo esperado** para ese ítem y ese nivel de habilidad
- **Patrones de respuesta imposibles** (acierta ítems difíciles, falla fáciles del mismo concepto)
- **Coherencia entre práctica libre y sesiones supervisadas**
- **Fingerprint de dispositivo y sesión**
- **Detección de cambio de foco de ventana** durante sesiones evaluativas
- **Velocidad de progresión atípica** vs. la distribución poblacional
- **Colusión**: patrones de respuesta idénticos entre usuarios en ventanas temporales cercanas

**Diseño de tiers de confianza:**

| Tier            | Cómo se obtiene                              | Qué peso tiene la evidencia               |
| --------------- | -------------------------------------------- | ----------------------------------------- |
| **Práctica**    | Uso libre en la app                          | Informa el modelo, no la credencial       |
| **Verificada**  | Sesión con detección de integridad activa    | Peso completo en la credencial            |
| **Supervisada** | Cámara + bloqueo de app + ítems nunca vistos | Peso máximo, requerido para niveles altos |
| **Presencial**  | En un centro aliado (academia, colegio)      | Peso máximo + sello institucional         |

🎯 **El tier presencial es un producto B2B enorme**: cualquier institución puede volverse un centro de verificación Diveredu. Ese es el modelo Pearson VUE, aplicado a todo el conocimiento.

---

# PARTE III — ESPECIFICACIÓN TÉCNICA

## 6. STACK TECNOLÓGICO

```yaml
# FRONTEND
web:              Next.js 15 (App Router) + TypeScript + Tailwind CSS
componentes:      shadcn/ui (Radix primitives)
estado_servidor:  TanStack Query
estado_cliente:   Zustand
mobile:           Expo (React Native) — compartir lógica de dominio vía paquete TS
offline:          IndexedDB (Dexie) + cola de sincronización + service worker
graficos:         Recharts
matemáticas:      KaTeX (render de LaTeX en ítems)

# BACKEND
api:              Next.js Route Handlers (fase 1) → NestJS o Fastify (fase 3+)
runtime:          Node.js 22 LTS
lenguaje:         TypeScript estricto (noUncheckedIndexedAccess: true)
validacion:       Zod en cada frontera
orm:              Prisma (Postgres) — con SQL crudo para queries analíticas
jobs:             BullMQ + Redis (calibración, pagos, recomputación de scheduler)
motor_analitico:  Python (FastAPI) para IRT/BKT/FSRS — servicio separado

# DATOS
principal:        PostgreSQL 16 (Supabase o Neon)
extensiones:      pgvector (búsqueda semántica de conceptos y deduplicación de ítems)
cache:            Redis (Upstash)
eventos:          tabla append-only en Postgres → migrar a ClickHouse cuando >100M filas
objetos:          Cloudflare R2 (videos, imágenes de ítems, exportes)
busqueda:         Postgres FTS (fase 1) → Typesense (fase 3)

# IA
tutor:            Claude (Anthropic API) con contexto restringido — sin clave de respuesta
generacion:       Claude para variantes de ítems, pistas jerárquicas, explicaciones
ocr:              Google Vision API o Claude visión para digitalizar fichas físicas
embeddings:       para deduplicar ítems y mapear contenido nuevo a conceptos existentes
guardrails:       validador determinístico post-LLM: si la salida contiene la respuesta, se descarta

# VIDEO
fase_1:           embed YouTube (costo cero, aprovecha creadores que ya publican ahí)
fase_3:           Mux o Cloudflare Stream (control de analítica de reproducción real)

# INFRA
hosting:          Vercel (web) + Fly.io o Railway (servicio Python)
pagos:            Culqi o Mercado Pago (Perú) + Yape/Plin deep links
observabilidad:   PostHog (producto) + Sentry (errores) + OpenTelemetry
feature_flags:    PostHog flags — necesarios para el motor de experimentación
credenciales:     did:web + firmas Ed25519, formato Open Badges 3.0 / W3C VC
```

**Restricciones no negociables de arquitectura:**

1. La API del tutor **nunca** recibe `correct_option` en su contexto.
2. Toda escritura al Evidence Ledger es **append-only**. Sin UPDATE, sin DELETE.
3. Todo evento evaluativo lleva `integrity_tier` desde el momento de creación.
4. El cliente móvil debe funcionar **sin red** para una sesión completa de práctica.
5. Cada parámetro psicométrico se **aprende de datos**; ninguno se codifica a mano.

## 7. MODELO DE DATOS COMPLETO

```sql
-- ═══════════════════════════════════════════════════════════════
-- BLOQUE A · IDENTIDAD Y CONTEXTO
-- ═══════════════════════════════════════════════════════════════

CREATE TYPE user_role AS ENUM (
  'learner','contributor','curator','creator','institution_admin','staff'
);

CREATE TABLE users (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  handle            CITEXT UNIQUE NOT NULL,
  email             CITEXT UNIQUE,
  phone             TEXT UNIQUE,           -- clave en LatAm: muchos no usan email
  display_name      TEXT NOT NULL,
  avatar_url        TEXT,
  role              user_role NOT NULL DEFAULT 'learner',
  locale            TEXT NOT NULL DEFAULT 'es-PE',
  timezone          TEXT NOT NULL DEFAULT 'America/Lima',
  xp_total          BIGINT NOT NULL DEFAULT 0,
  reputation        INT NOT NULL DEFAULT 0,
  streak_current    INT NOT NULL DEFAULT 0,
  streak_best       INT NOT NULL DEFAULT 0,
  last_active_date  DATE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- El objetivo del usuario: qué examen, cuándo, con qué meta diaria.
-- Un usuario puede tener varios (postula a dos universidades).
CREATE TABLE learning_goals (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id         UUID NOT NULL REFERENCES programs(id),
  target_date        DATE NOT NULL,          -- fecha del examen: el scheduler la usa
  daily_minutes      INT NOT NULL DEFAULT 45,
  target_percentile  INT,                    -- "quiero estar en el top 10%"
  status             TEXT NOT NULL DEFAULT 'active',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX ON learning_goals (user_id, status);

-- ═══════════════════════════════════════════════════════════════
-- BLOQUE B · EL GRAFO DE CONCEPTOS  (el corazón de la escalabilidad)
-- ═══════════════════════════════════════════════════════════════

CREATE TABLE concepts (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug               TEXT UNIQUE NOT NULL,        -- 'ecuaciones-cuadraticas'
  name               TEXT NOT NULL,
  summary            TEXT,
  domain             TEXT NOT NULL,               -- 'matematica','fisica','contabilidad'
  -- Parámetros APRENDIDOS, nunca escritos a mano:
  difficulty_est     REAL,                        -- media de b de sus ítems
  median_time_to_mastery_min INT,
  embedding          VECTOR(1536),                -- deduplicación y mapeo semántico
  status             TEXT NOT NULL DEFAULT 'active',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX ON concepts USING ivfflat (embedding vector_cosine_ops);

CREATE TABLE concept_edges (
  from_concept  UUID NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  to_concept    UUID NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  edge_type     TEXT NOT NULL,        -- 'prerequisite' | 'related' | 'refines'
  strength      REAL NOT NULL DEFAULT 1.0,  -- aprendido: correlación de dominio observada
  PRIMARY KEY (from_concept, to_concept, edge_type),
  CHECK (from_concept <> to_concept)
);

-- ═══════════════════════════════════════════════════════════════
-- BLOQUE C · CURRÍCULOS  (vistas sobre el grafo — aquí está la escala)
-- ═══════════════════════════════════════════════════════════════

CREATE TABLE institutions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          TEXT UNIQUE NOT NULL,       -- 'unsaac'
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL,              -- 'university','school','academy','company'
  country       TEXT NOT NULL,              -- ISO-3166
  region        TEXT,
  logo_url      TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Un "programa" es un objetivo evaluable: UNSAAC Grupo A Ordinario.
CREATE TABLE programs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id  UUID NOT NULL REFERENCES institutions(id),
  slug            TEXT NOT NULL,
  name            TEXT NOT NULL,            -- 'Grupo A — Ingenierías'
  admission_mode  TEXT,                     -- 'ordinario','primera_oportunidad','cepre',...
  -- La estructura completa del examen, versionada:
  exam_blueprint  JSONB NOT NULL,
  active_from     DATE,
  active_to       DATE,
  UNIQUE (institution_id, slug, admission_mode)
);

/* exam_blueprint — ESTE JSON ES LO QUE HACE QUE AGREGAR UNA UNIVERSIDAD
   SEA UN FORMULARIO DE 30 MINUTOS Y NO UN PROYECTO DE 3 MESES:

{
  "total_items": 200,
  "duration_min": 180,
  "options_per_item": 5,
  "scoring": { "correct": 20, "wrong": -1.125, "blank": 0 },
  "sections": [
    { "subject": "matematica", "items": 40, "weight": 0.20,
      "concept_tags": ["algebra","geometria","trigonometria","aritmetica","rm"] },
    { "subject": "fisica",     "items": 30, "weight": 0.15,
      "concept_tags": ["mecanica","calor","ondas","electricidad"] }
  ]
}
*/

-- El mapeo currículo → grafo. Aquí vive el conocimiento hiperlocal.
CREATE TABLE program_concepts (
  program_id      UUID NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  concept_id      UUID NOT NULL REFERENCES concepts(id),
  subject         TEXT NOT NULL,
  topic           TEXT,
  -- APRENDIDO de exámenes históricos: cuántos ítems de este concepto salen
  exam_frequency  REAL NOT NULL DEFAULT 0,
  -- Puntos esperados si dominas este concepto. Impulsa la priorización.
  expected_points REAL NOT NULL DEFAULT 0,
  order_index     INT,
  PRIMARY KEY (program_id, concept_id)
);

CREATE INDEX ON program_concepts (program_id, expected_points DESC);

-- ═══════════════════════════════════════════════════════════════
-- BLOQUE D · CONTENIDO
-- ═══════════════════════════════════════════════════════════════

CREATE TYPE content_status AS ENUM ('draft','in_review','published','rejected','retired');

-- Explicaciones: video, texto, imagen. Múltiples por concepto: es el punto.
CREATE TABLE explanations (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  concept_id       UUID NOT NULL REFERENCES concepts(id),
  creator_id       UUID NOT NULL REFERENCES users(id),
  format           TEXT NOT NULL,          -- 'video','text','image','audio'
  title            TEXT NOT NULL,
  body             TEXT,                   -- markdown + LaTeX
  media_url        TEXT,
  duration_sec     INT,
  style_tags       TEXT[],                 -- 'visual','formal','rapido','con-ejemplos'
  language         TEXT NOT NULL DEFAULT 'es',
  status           content_status NOT NULL DEFAULT 'draft',
  -- MÉTRICAS CAUSALES (calculadas por job, no por trigger):
  impressions      BIGINT NOT NULL DEFAULT 0,
  completions      BIGINT NOT NULL DEFAULT 0,
  value_added      REAL,      -- ← LA MÉTRICA QUE DEFINE EL PAGO
  value_added_se   REAL,      -- error estándar: sin esto no puedes pagar con justicia
  va_sample_size   INT NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX ON explanations (concept_id, status, value_added DESC NULLS LAST);

-- Ítems: la unidad de evidencia.
CREATE TABLE items (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  concept_id       UUID NOT NULL REFERENCES concepts(id),
  author_id        UUID REFERENCES users(id),
  source           TEXT,                    -- 'community','official_past_exam','ai_generated'
  source_ref       TEXT,                    -- 'UNSAAC Ordinario 2023-I, pregunta 47'
  stem             TEXT NOT NULL,           -- enunciado, markdown + LaTeX
  stem_media_url   TEXT,
  options          JSONB NOT NULL,          -- [{"key":"A","text":"...","media":null}, ...]
  correct_option   CHAR(1) NOT NULL,        -- ⚠️ NUNCA sale de la base hacia el cliente
  rationale        TEXT,                    -- por qué la correcta es correcta
  distractor_notes JSONB,                   -- {"B":"confundió signo del discriminante", ...}
  hint_ladder      JSONB,                   -- ["pista suave","pista media","casi solución"]
  -- PARÁMETROS PSICOMÉTRICOS APRENDIDOS (IRT 3PL):
  irt_a            REAL,                    -- discriminación
  irt_b            REAL,                    -- dificultad
  irt_c            REAL DEFAULT 0.20,       -- adivinanza (1/5 alternativas)
  irt_calibrated_n INT NOT NULL DEFAULT 0,  -- n de respuestas usadas
  irt_updated_at   TIMESTAMPTZ,
  p_value          REAL,                    -- proporción de acierto observada
  mean_time_ms     INT,
  exposure_count   BIGINT NOT NULL DEFAULT 0,
  status           content_status NOT NULL DEFAULT 'in_review',
  embedding        VECTOR(1536),            -- deduplicación de ítems repetidos
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX ON items (concept_id, status);
CREATE INDEX ON items (status, irt_b) WHERE status = 'published';
CREATE INDEX ON items USING ivfflat (embedding vector_cosine_ops);

-- ═══════════════════════════════════════════════════════════════
-- BLOQUE E · EL EVIDENCE LEDGER  (append-only, es el producto)
-- ═══════════════════════════════════════════════════════════════

CREATE TYPE integrity_tier AS ENUM ('practice','verified','proctored','in_person');

CREATE TABLE sessions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES users(id),
  goal_id          UUID REFERENCES learning_goals(id),
  kind             TEXT NOT NULL,       -- 'practice','review','mock_exam','assessment'
  tier             integrity_tier NOT NULL DEFAULT 'practice',
  device_fp        TEXT,
  started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at         TIMESTAMPTZ,
  integrity_score  REAL,                -- 0..1, calculado al cerrar
  integrity_flags  JSONB
);

CREATE INDEX ON sessions (user_id, started_at DESC);

-- LA TABLA MÁS IMPORTANTE DEL SISTEMA. Append-only. Nunca UPDATE. Nunca DELETE.
CREATE TABLE responses (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id        UUID NOT NULL REFERENCES sessions(id),
  user_id           UUID NOT NULL REFERENCES users(id),
  item_id           UUID NOT NULL REFERENCES items(id),
  concept_id        UUID NOT NULL REFERENCES concepts(id),
  chosen_option     CHAR(1),
  is_correct        BOOLEAN NOT NULL,
  time_ms           INT NOT NULL,
  confidence        SMALLINT,           -- 1..5 declarada ANTES de responder
  hints_used        SMALLINT NOT NULL DEFAULT 0,
  -- Atribución causal: qué explicación vio antes, y si fue asignada al azar
  explanation_id    UUID REFERENCES explanations(id),
  assignment_arm    TEXT,               -- 'random','chosen','none'
  tier              integrity_tier NOT NULL,
  -- Snapshot del estado ANTES de responder: indispensable para medir efecto causal
  prior_mastery     REAL,
  theta_before      REAL,               -- habilidad estimada antes
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
) PARTITION BY RANGE (created_at);

-- Particionar por mes desde el día uno. Esta tabla llega a miles de millones de filas.
CREATE TABLE responses_2026_08 PARTITION OF responses
  FOR VALUES FROM ('2026-08-01') TO ('2026-09-01');

CREATE INDEX ON responses (user_id, concept_id, created_at DESC);
CREATE INDEX ON responses (item_id, created_at DESC);
CREATE INDEX ON responses (explanation_id, created_at DESC)
  WHERE explanation_id IS NOT NULL;

-- ═══════════════════════════════════════════════════════════════
-- BLOQUE F · ESTADO DE DOMINIO Y PROGRAMACIÓN
-- ═══════════════════════════════════════════════════════════════

CREATE TABLE mastery_states (
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  concept_id        UUID NOT NULL REFERENCES concepts(id),
  mastery           REAL NOT NULL DEFAULT 0.0,   -- P(domina), 0..1
  mastery_se        REAL NOT NULL DEFAULT 0.5,   -- incertidumbre de la estimación
  -- Parámetros FSRS de memoria:
  stability         REAL NOT NULL DEFAULT 0.0,   -- días hasta retención 90%
  difficulty        REAL NOT NULL DEFAULT 5.0,   -- dificultad personal (1..10)
  retrievability    REAL,                        -- P(recordar AHORA) — calculado
  reps              INT NOT NULL DEFAULT 0,
  lapses            INT NOT NULL DEFAULT 0,
  last_review_at    TIMESTAMPTZ,
  due_at            TIMESTAMPTZ,
  evidence_count    INT NOT NULL DEFAULT 0,
  verified_count    INT NOT NULL DEFAULT 0,      -- evidencia de tier verified+
  PRIMARY KEY (user_id, concept_id)
);

CREATE INDEX ON mastery_states (user_id, due_at) WHERE due_at IS NOT NULL;
CREATE INDEX ON mastery_states (user_id, mastery);

-- ═══════════════════════════════════════════════════════════════
-- BLOQUE G · CREDENCIALES
-- ═══════════════════════════════════════════════════════════════

CREATE TABLE credentials (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES users(id),
  program_id         UUID REFERENCES programs(id),
  concept_scope      UUID[],                  -- conceptos cubiertos
  title              TEXT NOT NULL,
  level              TEXT NOT NULL,           -- 'bronze','silver','gold','diamond'
  -- La foto del momento de emisión:
  mastery_at_issue   REAL NOT NULL,
  percentile_at_issue INT,
  evidence_items     INT NOT NULL,
  evidence_sessions  INT NOT NULL,
  proctored_items    INT NOT NULL DEFAULT 0,
  integrity_index    REAL NOT NULL,
  -- El decaimiento: recalculado on-demand al verificar
  decay_model        JSONB NOT NULL,          -- parámetros para computar retención hoy
  issued_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  revalidated_at     TIMESTAMPTZ,
  -- Verificabilidad criptográfica
  vc_jwt             TEXT NOT NULL,           -- W3C Verifiable Credential firmada
  public_slug        TEXT UNIQUE NOT NULL,    -- diveredu.com/c/{slug}
  revoked_at         TIMESTAMPTZ,
  revoked_reason     TEXT
);

CREATE INDEX ON credentials (user_id, issued_at DESC);

-- Cada consulta de verificación se registra. Esto es un producto B2B en sí mismo.
CREATE TABLE credential_verifications (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  credential_id  UUID NOT NULL REFERENCES credentials(id),
  verifier_org   TEXT,
  verifier_ip_h  TEXT,                        -- hasheado
  retention_at_check REAL,
  checked_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ═══════════════════════════════════════════════════════════════
-- BLOQUE H · CREATOR ECONOMY
-- ═══════════════════════════════════════════════════════════════

CREATE TABLE creator_payouts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id        UUID NOT NULL REFERENCES users(id),
  period_start      DATE NOT NULL,
  period_end        DATE NOT NULL,
  -- Desglose de las tres fuentes:
  base_amount       NUMERIC(12,2) NOT NULL DEFAULT 0,  -- por exposición
  value_added_bonus NUMERIC(12,2) NOT NULL DEFAULT 0,  -- por efecto causal
  tips_amount       NUMERIC(12,2) NOT NULL DEFAULT 0,  -- propinas directas
  total_amount      NUMERIC(12,2) NOT NULL,
  currency          TEXT NOT NULL DEFAULT 'PEN',
  computation       JSONB NOT NULL,           -- auditoría completa del cálculo
  status            TEXT NOT NULL DEFAULT 'pending',
  paid_at           TIMESTAMPTZ,
  UNIQUE (creator_id, period_start, period_end)
);

-- Cada asignación aleatoria de explicación. Sin esto no hay causalidad.
CREATE TABLE experiment_assignments (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id),
  concept_id     UUID NOT NULL REFERENCES concepts(id),
  explanation_id UUID NOT NULL REFERENCES explanations(id),
  stratum        TEXT NOT NULL,   -- bucket de mastery previo: la clave de la validez
  assigned_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  outcome_mastery_delta REAL,     -- llenado por el job de evaluación
  outcome_measured_at   TIMESTAMPTZ
);

CREATE INDEX ON experiment_assignments (concept_id, stratum, assigned_at);

-- ═══════════════════════════════════════════════════════════════
-- BLOQUE I · COMUNIDAD Y MODERACIÓN
-- ═══════════════════════════════════════════════════════════════

CREATE TABLE contributions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id),
  kind           TEXT NOT NULL,     -- 'item','explanation','concept_edit','correction'
  target_id      UUID,
  status         TEXT NOT NULL DEFAULT 'pending',
  reviews_needed INT NOT NULL DEFAULT 3,
  reviews_ok     INT NOT NULL DEFAULT 0,
  reviews_bad    INT NOT NULL DEFAULT 0,
  xp_awarded     INT NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE reviews (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contribution_id UUID NOT NULL REFERENCES contributions(id),
  reviewer_id     UUID NOT NULL REFERENCES users(id),
  verdict         TEXT NOT NULL,     -- 'approve','reject','needs_edit'
  reason          TEXT,
  -- El revisor también se evalúa: ¿su veredicto coincidió con el resultado final?
  was_correct     BOOLEAN,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contribution_id, reviewer_id)
);

CREATE TABLE institution_seats (
  institution_id  UUID NOT NULL REFERENCES institutions(id),
  user_id         UUID NOT NULL REFERENCES users(id),
  cohort          TEXT,              -- 'Aula 3B', 'Ciclo Verano 2026'
  seat_status     TEXT NOT NULL DEFAULT 'active',
  assigned_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (institution_id, user_id)
);
```

## 8. LOS ALGORITMOS

### 8.1 Calibración de ítems — Elo online → IRT batch

**Problema:** un ítem nuevo no tiene parámetros. Necesitas estimarlos rápido y refinarlos después.

**Solución en dos velocidades:**

```python
# ═══ VELOCIDAD 1: Elo online — actualiza en cada respuesta, tiempo real ═══
K_USER_BASE = 0.20
K_ITEM_BASE = 0.30

def elo_update(theta_user, b_item, is_correct, n_user_resp, n_item_resp):
    """
    theta_user: habilidad estimada del usuario (escala logit)
    b_item:     dificultad estimada del ítem (misma escala)
    K decae con la experiencia: estimaciones nuevas se mueven rápido,
    estimaciones maduras se mueven poco.
    """
    expected = 1.0 / (1.0 + math.exp(-(theta_user - b_item)))
    k_user = K_USER_BASE / (1.0 + n_user_resp / 60.0)
    k_item = K_ITEM_BASE / (1.0 + n_item_resp / 120.0)
    outcome = 1.0 if is_correct else 0.0
    return (
        theta_user + k_user * (outcome - expected),
        b_item     - k_item * (outcome - expected),
    )

# ═══ VELOCIDAD 2: IRT 3PL batch — job nocturno, precisión completa ═══
# Requisito mínimo: 200 respuestas por ítem antes de estimar 'a' y 'c'.
# Con <200 se usa el b de Elo y a=1.0, c=0.20 por defecto.
#
# P(correcto | theta) = c + (1 - c) / (1 + exp(-a * (theta - b)))
#
# Estimación: Marginal Maximum Likelihood (EM) con prior N(0,1) sobre theta.
# Librerías: `girth` o `py-irt`. Correr semanalmente por dominio.
#
# CONTROL DE CALIDAD AUTOMÁTICO — retirar ítems que fallan:
#   a < 0.4               → no discrimina, es ruido
#   p_value > 0.95        → trivial, no aporta información
#   p_value < 0.15        → ambiguo o mal redactado
#   correlación punto-biserial negativa → probablemente la clave está mal
#
# 🎯 Este control automático es lo que permite aceptar contenido comunitario
#    a escala sin un ejército de moderadores. La estadística modera.
```

### 8.2 Estimación de dominio — Bayesian Knowledge Tracing extendido

```python
def bkt_update(mastery_prior, is_correct, item_params, hints_used, time_ratio):
    """
    BKT clásico + tres extensiones que importan:
    1. Slip/guess derivados de los parámetros IRT del ítem (no constantes)
    2. Penalización por pistas usadas
    3. Señal de tiempo: responder mucho más rápido de lo esperado es sospechoso
    """
    a, b, c = item_params['a'], item_params['b'], item_params['c']

    p_guess = c                                   # adivinar: el parámetro c del ítem
    p_slip  = max(0.02, 0.15 - 0.05 * a)          # ítems discriminativos → menos slip

    # Cada pista reduce el valor evidencial de un acierto
    if is_correct and hints_used > 0:
        p_guess = min(0.85, p_guess + 0.22 * hints_used)

    # Respuesta anómalamente rápida y correcta → posible copia
    if is_correct and time_ratio < 0.3:
        p_guess = min(0.90, p_guess + 0.30)

    if is_correct:
        num = mastery_prior * (1 - p_slip)
        den = num + (1 - mastery_prior) * p_guess
    else:
        num = mastery_prior * p_slip
        den = num + (1 - mastery_prior) * (1 - p_guess)

    posterior = num / max(den, 1e-9)

    # P(transición): probabilidad de aprender por haber practicado
    P_LEARN = 0.11
    return posterior + (1 - posterior) * P_LEARN
```

### 8.3 Memoria y olvido — FSRS con objetivo en fecha de examen

```python
# FSRS (Free Spaced Repetition Scheduler) modela tres variables:
#   S = estabilidad (días hasta que la retención caiga a 90%)
#   D = dificultad personal del ítem para este usuario (1..10)
#   R = recuperabilidad (probabilidad de recordar AHORA)

def retrievability(days_since_review, stability):
    """Curva de olvido de potencia (FSRS-5)."""
    if stability <= 0:
        return 0.0
    return (1 + (19.0/81.0) * days_since_review / stability) ** -0.5

def next_interval(stability, target_retention=0.90):
    """Intervalo hasta que R caiga al objetivo."""
    return (stability * 81.0/19.0) * ((target_retention ** -2.0) - 1)


# ═══ LA INNOVACIÓN DE DIVEREDU: retención objetivo variable en el tiempo ═══
def target_retention_for(days_to_exam, concept_expected_points, total_points):
    """
    Anki optimiza retención constante para siempre.
    Duolingo optimiza engagement.
    DIVEREDU OPTIMIZA UN PICO EN LA FECHA DEL EXAMEN.

    Dos ajustes clave:
    - Cerca del examen: subir retención objetivo (repasar más, aunque cueste)
    - Conceptos de bajo peso en el examen: dejar decaer, no gastar tiempo ahí
    """
    # Urgencia temporal
    if days_to_exam <= 7:    base = 0.97
    elif days_to_exam <= 30: base = 0.94
    elif days_to_exam <= 90: base = 0.90
    else:                    base = 0.85

    # Peso curricular: un concepto que vale 8 de 200 puntos merece más retención
    weight = concept_expected_points / max(total_points, 1)
    adjustment = 0.06 * (weight / 0.02 - 1)     # 2% del examen = neutral
    return max(0.75, min(0.98, base + adjustment))
```

🎯 **Esta función es una ventaja de producto real.** Ningún competidor programa repasos en función del valor curricular del concepto y de los días que faltan para una fecha externa. Es la diferencia entre "estudiar" y "estar en tu pico el día que importa".

### 8.4 Selección adaptativa de ítems

```python
def select_next_item(user, goal, candidate_items):
    """
    Función objetivo compuesta. Cada término responde a una necesidad distinta.
    """
    scored = []
    for item in candidate_items:
        m = user.mastery[item.concept_id]

        # 1. DIFICULTAD DESEABLE — apuntar a P(acierto) ≈ 0.78
        #    Ni trivial (no enseña) ni imposible (desmotiva)
        p_correct = irt_probability(user.theta, item.a, item.b, item.c)
        desirable = 1.0 - abs(p_correct - 0.78) / 0.78

        # 2. GANANCIA DE INFORMACIÓN — ítems que más reducen incertidumbre
        info = fisher_information(user.theta, item.a, item.b, item.c)

        # 3. URGENCIA DE REPASO — conceptos cuya retención está cayendo
        urgency = max(0.0, target_retention_for(...) - m.retrievability)

        # 4. VALOR CURRICULAR — puntos esperados en el examen real
        curricular = program_concepts[item.concept_id].expected_points / 20.0

        # 5. PREREQUISITOS — no evaluar C si B no está dominado
        if not prerequisites_satisfied(user, item.concept_id, threshold=0.65):
            continue

        # 6. CONTROL DE EXPOSICIÓN — no quemar el banco de ítems
        exposure_penalty = min(1.0, item.exposure_count / 50_000)

        # 7. INTERCALADO — penalizar repetir el mismo concepto seguido
        interleave = 0.5 if item.concept_id == user.last_concept_id else 1.0

        score = (
            0.28 * desirable +
            0.18 * normalize(info) +
            0.24 * urgency +
            0.20 * curricular -
            0.10 * exposure_penalty
        ) * interleave

        scored.append((score, item))

    # Muestreo suave del top-k: evita que todos vean la misma secuencia
    return weighted_sample(sorted(scored, reverse=True)[:12])
```

### 8.5 Valor agregado del creador — el algoritmo que define los pagos

```python
"""
EL PROBLEMA: ¿cómo sabes que el profesor Juan enseña mejor que la profesora María?

RESPUESTA INGENUA (mal): comparar el dominio posterior de quienes vieron a cada uno.
  → Sesgo de selección fatal. Si los estudiantes buenos eligen a Juan,
    Juan parece mejor sin serlo.

RESPUESTA DE DIVEREDU (bien): asignación aleatoria estratificada.
"""

def assign_explanation(user, concept_id):
    """
    Cuando existen 2+ explicaciones publicadas para un concepto, una fracción
    del tráfico se asigna AL AZAR dentro del estrato de dominio del usuario.
    El resto respeta la preferencia declarada del usuario.
    """
    candidates = get_published_explanations(concept_id)
    if len(candidates) < 2:
        return candidates[0], 'none'

    stratum = mastery_bucket(user.mastery[concept_id])   # 'low','mid','high'

    # 25% del tráfico va al experimento. Suficiente potencia, poco costo de UX.
    if random.random() < 0.25:
        chosen = random.choice(candidates)
        log_assignment(user.id, concept_id, chosen.id, stratum)
        return chosen, 'random'

    # 75%: la preferencia del usuario manda (mejor UX, y también informa)
    return rank_by_user_preference(user, candidates)[0], 'chosen'


def compute_value_added(explanation_id, window_days=30):
    """
    Efecto causal medido SOLO sobre el brazo aleatorio.
    Outcome: delta de dominio en las 72 h posteriores a la exposición,
    medido con ítems que el usuario NO había visto antes.
    """
    arms = fetch_random_arm_assignments(explanation_id, window_days)
    if len(arms) < 120:
        return None, None, len(arms)     # sin potencia estadística, sin bono

    deltas_by_stratum = group_by_stratum(arms)
    effects, weights = [], []

    for stratum, rows in deltas_by_stratum.items():
        treated = [r.outcome_mastery_delta for r in rows]
        control = stratum_baseline_delta(explanation_id, stratum, window_days)
        if len(treated) < 30:
            continue
        effects.append(mean(treated) - control)
        weights.append(len(treated))

    if not effects:
        return None, None, len(arms)

    va = weighted_mean(effects, weights)
    se = weighted_se(effects, weights)
    return va, se, len(arms)


def creator_payout(creator, period, revenue_pool):
    """
    TRES COMPONENTES. El bono causal es el que domina — por diseño.
    """
    total = Decimal('0')
    breakdown = []

    for exp in creator.published_explanations:
        # A) BASE por exposición — sostiene a creadores nuevos sin datos aún
        base = Decimal(exp.completions_in(period)) * RATE_PER_COMPLETION

        # B) BONO CAUSAL — el corazón del sistema
        bonus = Decimal('0')
        if exp.value_added is not None and exp.va_sample_size >= 120:
            # Solo el efecto estadísticamente distinguible de cero se paga.
            # Restar 1 error estándar es un estimador conservador y honesto.
            va_conservative = max(0.0, exp.value_added - exp.value_added_se)
            bonus = base * Decimal(str(min(4.0, 1.0 + va_conservative * 12.0)))

        # C) PROPINAS de estudiantes — 85% al creador
        tips = exp.tips_in(period) * Decimal('0.85')

        line = base + bonus + tips
        total += line
        breakdown.append({
            'explanation_id': str(exp.id),
            'base': str(base), 'value_added_bonus': str(bonus), 'tips': str(tips),
            'va': exp.value_added, 'va_se': exp.value_added_se,
            'n': exp.va_sample_size,
        })

    return total, breakdown
```

### 🎯 POR QUÉ ESTE ALGORITMO ES EL FOSO MÁS PROFUNDO DE DIVEREDU

1. **Un profesor que enseña bien gana 4x lo que gana uno mediocre con las mismas vistas.** El mejor talento pedagógico migra a Diveredu y no se va.
2. **No se puede falsificar con marketing.** No importa tu audiencia previa: si tus estudiantes no aprenden, no cobras el bono.
3. **Requiere volumen de usuarios para funcionar.** Un competidor nuevo con 500 usuarios no tiene potencia estadística para replicarlo. La barrera crece con tu escala.
4. **Resuelve la debilidad #1 de PhysicsWallah** (dependencia de profesores estrella): aquí ningún profesor es indispensable porque cada concepto tiene múltiples explicaciones compitiendo.
5. **Genera un dataset único en el mundo:** "qué explicación de qué concepto funciona mejor para qué perfil de estudiante". Ese dataset no existe en ningún lado y no se puede comprar.

### 8.6 Motor de integridad

```python
INTEGRITY_SIGNALS = {
    # (peso, función que devuelve 0..1 donde 1 = sospechoso)
    'speed_anomaly':      (0.25, lambda s: fraction_items_under_30pct_expected_time(s)),
    'pattern_inversion':  (0.20, lambda s: hard_correct_easy_wrong_rate(s)),
    'focus_loss':         (0.15, lambda s: window_blur_events(s) / max(s.item_count,1)),
    'device_switch':      (0.10, lambda s: 1.0 if s.device_changed_midsession else 0.0),
    'answer_collusion':   (0.20, lambda s: max_response_similarity_with_peers(s)),
    'tier_divergence':    (0.10, lambda s: abs(s.practice_score - s.proctored_score)),
}

def integrity_score(session):
    suspicion = sum(w * f(session) for w, f in INTEGRITY_SIGNALS.values())
    return max(0.0, 1.0 - suspicion)

# POLÍTICA DE APLICACIÓN — gradual, nunca acusatoria
#   score >= 0.85  → evidencia con peso completo
#   0.60–0.85      → peso reducido (×0.5); no se avisa al usuario
#   0.35–0.60      → evidencia excluida de la credencial; se pide sesión supervisada
#   < 0.35         → revisión manual; posible revocación de credencial
#
# ⚠️ NUNCA acusar automáticamente. Un falso positivo destruye la confianza
#    del usuario más de lo que un falso negativo daña la credencial.
```

### 8.7 Predicción de resultado — el número que vende el producto

```python
def predict_exam_score(user, program):
    """
    Simulación Monte Carlo del examen real usando el blueprint del programa.
    Este número es la propuesta de valor entera del producto en una cifra.
    """
    bp = program.exam_blueprint
    runs = []

    for _ in range(2000):
        total = 0.0
        for section in bp['sections']:
            for _ in range(section['items']):
                # Muestrear un concepto según su frecuencia histórica en el examen
                c = sample_concept(section['concept_tags'], weights='exam_frequency')
                m = user.mastery.get(c)

                # P(acierto) considera dominio Y retención al día del examen
                days_out = (user.goal.target_date - today()).days
                r_at_exam = retrievability(
                    days_since_review=(days_out + m.days_since_review),
                    stability=m.stability
                )
                p = m.mastery * r_at_exam + (1 - m.mastery * r_at_exam) * 0.20

                if random.random() < p:
                    total += bp['scoring']['correct']
                else:
                    total += bp['scoring']['wrong']
        runs.append(total)

    return {
        'p10': percentile(runs, 10),
        'p50': percentile(runs, 50),
        'p90': percentile(runs, 90),
        'p_admission': fraction(runs, above=program.historical_cutoff),
        'delta_if_plan_completed': simulate_with_completed_plan(user, program),
    }
```

**En pantalla, para el estudiante:**

```
┌─────────────────────────────────────────────────────┐
│  Si el examen fuera mañana                          │
│                                                      │
│      132 / 200 puntos                               │
│      Probabilidad de ingreso:  38%                   │
│      Nota de corte histórica:  148                   │
│                                                      │
│  Si completas tu plan (57 días restantes)           │
│      169 / 200 puntos                               │
│      Probabilidad de ingreso:  81%   ▲ +43 pts      │
│                                                      │
│  Lo que más te suma ahora:                          │
│   1. Trigonometría — Identidades      +11 pts       │
│   2. Física — Cinemática              + 8 pts       │
│   3. Química — Estequiometría         + 7 pts       │
│                                                      │
│            [ Empezar sesión de 22 min ]             │
└─────────────────────────────────────────────────────┘
```

🎯 **Esta pantalla es el producto.** Es lo que ninguna academia puede dar y lo que hace que el estudiante abra la app todos los días. Vende esperanza cuantificada y ansiedad accionable, que son las dos emociones que gobiernan a un postulante.

## 9. CONTRATOS DE API

```typescript
// ═══ APRENDIZAJE ═══
POST   /api/v1/sessions                    // { goalId, kind, tier } → { sessionId, items[] }
GET    /api/v1/sessions/:id/next           // → { item, hintsAvailable, timeExpectedMs }
POST   /api/v1/responses                   // { sessionId, itemId, chosen, timeMs, confidence }
                                           // → { correct, rationale, masteryDelta, xp, nextDue }
POST   /api/v1/sessions/:id/close          // → { summary, integrityScore, xpEarned }

// ⚠️ El payload de `item` NUNCA incluye correct_option.
// Se valida en el servidor. Regla enforced por test de integración.

// ═══ TUTOR SOCRÁTICO ═══
POST   /api/v1/tutor/hint                  // { itemId, attemptContext } → { hint, level }
POST   /api/v1/tutor/ask                   // { itemId, question } → { socraticResponse }
// ⚠️ El servicio de tutor recibe: stem, options, hint_ladder, mastery del usuario,
//    historial de errores. NO recibe: correct_option, rationale.

// ═══ PLAN Y PREDICCIÓN ═══
GET    /api/v1/plan/today                  // → { blocks[], estimatedMinutes, rationale }
GET    /api/v1/prediction/:goalId          // → { p10,p50,p90, pAdmission, topGains[] }
GET    /api/v1/mastery/:goalId             // → { bySubject[], byConcept[], weakest[] }

// ═══ CONTENIDO Y COMUNIDAD ═══
POST   /api/v1/items                       // contribución de ítem
POST   /api/v1/items/ingest-image          // OCR de ficha física → ítem borrador
POST   /api/v1/explanations                // contribución de explicación
GET    /api/v1/concepts/:id/explanations    // ordenadas por ajuste al usuario
POST   /api/v1/reviews                     // { contributionId, verdict, reason }
POST   /api/v1/votes                       // { targetType, targetId, value }

// ═══ CREDENCIALES ═══
POST   /api/v1/credentials/issue           // { goalId | conceptScope } → { credential }
GET    /api/v1/credentials/:slug           // público, sin auth
POST   /api/v1/credentials/:slug/verify    // → { valid, retentionToday, issuedAt, integrity }
GET    /api/v1/credentials/:slug/vc.jwt    // W3C VC firmada, para verificadores externos

// ═══ INSTITUCIONAL (B2B) ═══
GET    /api/v1/org/:id/cohorts             // → cohortes y matrícula
GET    /api/v1/org/:id/analytics           // → dominio agregado, temas críticos, riesgo
GET    /api/v1/org/:id/at-risk             // → estudiantes con baja probabilidad de ingreso
POST   /api/v1/org/:id/assessments         // programar evaluación supervisada
POST   /api/v1/org/:id/seats               // asignar/revocar asientos

// ═══ CREADORES ═══
GET    /api/v1/creator/dashboard           // → VA por explicación, IC, ingresos proyectados
GET    /api/v1/creator/payouts             // → historial con desglose auditable
```

## 10. FASES DE CONSTRUCCIÓN — PROMPTS PARA CLAUDE CODE

Cada fase es autocontenida, testeable y entregable. **No saltes fases.**

---

### FASE 0 — Fundación (semana 1)

> **Prompt para Claude Code:**
> "Inicializa un monorepo con pnpm workspaces: `apps/web` (Next.js 15 App Router + TypeScript estricto + Tailwind + shadcn/ui), `packages/domain` (lógica pura de dominio, sin dependencias de framework), `packages/db` (Prisma). Configura Postgres con la extensión pgvector. Implementa el esquema completo del bloque A al I de este documento como migraciones de Prisma, respetando el particionado por rango de `responses`. Añade Zod schemas espejo de cada modelo en `packages/domain`. Configura Vitest con >80% de cobertura obligatoria en `packages/domain`. Configura ESLint estricto y un pre-commit hook con lint-staged."

**Criterios de aceptación:**

- [ ] `pnpm test` pasa con >80% de cobertura en `packages/domain`
- [ ] Las migraciones aplican limpio sobre una base vacía
- [ ] Existe partición para el mes en curso y el siguiente, creada por job
- [ ] `tsc --noEmit` sin errores con `strict: true` y `noUncheckedIndexedAccess: true`

---

### FASE 1 — Motor de aprendizaje núcleo (semanas 2–4)

> **Prompt:**
> "Implementa en `packages/domain` los módulos puros y testeados: (a) `elo.ts` con la actualización online de la sección 8.1, (b) `bkt.ts` con la sección 8.2, (c) `fsrs.ts` con retrievability, next_interval y `targetRetentionFor` de la sección 8.3, (d) `selector.ts` con la función objetivo compuesta de 8.4. Cada módulo debe ser una función pura, sin I/O. Escribe property-based tests con fast-check: la mastery siempre queda en [0,1]; la retrievability es monótona decreciente en el tiempo; los intervalos crecen tras aciertos consecutivos; el selector nunca devuelve un ítem cuyos prerequisitos no están satisfechos. Luego cablea estos módulos a las rutas `/api/v1/sessions`, `/api/v1/sessions/:id/next` y `/api/v1/responses`."

**Criterios de aceptación:**

- [ ] Un test de integración confirma que `correct_option` **nunca** aparece en ninguna respuesta HTTP antes de que el usuario responda
- [ ] Property tests pasan con 1,000 casos generados por propiedad
- [ ] Una sesión de 20 ítems completa en <400 ms p95 con 10,000 ítems sembrados
- [ ] El estado de dominio persiste correctamente y es idempotente ante reintentos

---

### FASE 2 — Ingesta de contenido (semanas 5–6)

> **Prompt:**
> "Construye el pipeline de ingesta: (a) endpoint que recibe una foto de una ficha de academia, la pasa por OCR (Claude visión), y extrae enunciado + 5 alternativas en JSON estructurado con validación Zod; (b) pantalla de revisión donde el usuario corrige el OCR antes de enviar; (c) deduplicación por embedding: si la similitud coseno con un ítem existente supera 0.94, fusionar en lugar de crear; (d) auto-mapeo del ítem al concepto más cercano del grafo por embedding, con confirmación humana si la similitud está por debajo de 0.80; (e) cola de revisión comunitaria con la regla de 3 aprobaciones (al menos una de un curator). Incluye seed script que carga el grafo de conceptos de UNSAAC Grupo A completo desde un archivo YAML."

**Criterios de aceptación:**

- [ ] Una foto de ficha produce un ítem borrador correcto en <8 s
- [ ] La deduplicación detecta >90% de duplicados en un set de prueba etiquetado
- [ ] Ningún ítem llega a `published` sin 3 revisiones
- [ ] El seed carga ≥200 conceptos de UNSAAC Grupo A con sus aristas de prerequisito

---

### FASE 3 — Tutor socrático restringido (semana 7)

> **Prompt:**
> "Implementa el servicio de tutor con una restricción arquitectónica dura: la función que construye el contexto para el LLM (`buildTutorContext`) debe recibir un objeto `SafeItem` que por construcción de tipos NO contiene `correctOption` ni `rationale` — usa un tipo TypeScript `Omit<Item,'correctOption'|'rationale'>` y una función de saneamiento en la frontera. Genera con Claude una escalera de 3 pistas por ítem en el momento de publicación (no en tiempo de respuesta) y guárdala en `hint_ladder`. En runtime, el tutor solo puede: hacer preguntas socráticas, señalar en qué paso está el error, y devolver la siguiente pista de la escalera. Añade un guardrail determinístico post-generación: si la salida del LLM contiene el texto de la alternativa correcta o su valor numérico normalizado, se descarta y se devuelve la pista pregenerada. Escribe un test adversarial con 50 prompts de jailbreak intentando extraer la respuesta."

**Criterios de aceptación:**

- [ ] Los 50 prompts adversariales fallan en extraer la respuesta correcta
- [ ] El tipo `SafeItem` hace imposible pasar `correctOption` al constructor de contexto (falla en compilación)
- [ ] Latencia p95 del endpoint de pista <2.5 s
- [ ] Cada pista incrementa `hints_used` y penaliza el peso evidencial del acierto

---

### FASE 4 — Simulacros, predicción y credenciales (semanas 8–10)

> **Prompt:**
> "Implementa: (a) generador de simulacros que respeta `exam_blueprint` — misma cantidad de ítems por sección, misma distribución de dificultad IRT, mismo esquema de puntaje con penalización por error; (b) modo cronometrado con autoguardado cada 10 s y recuperación ante desconexión; (c) el simulador Monte Carlo de la sección 8.7 con 2,000 corridas, cacheado 6 h por usuario; (d) emisión de credenciales W3C Verifiable Credentials firmadas con Ed25519 usando `did:web:diveredu.com`, en formato Open Badges 3.0; (e) página pública de credencial en `/c/[slug]` que recalcula la retención al momento de la visita y registra la verificación; (f) endpoint de verificación que devuelve validez, retención de hoy e índice de integridad."

**Criterios de aceptación:**

- [ ] Un simulacro generado es estadísticamente indistinguible de un examen real en distribución de dificultad (test KS, p>0.05)
- [ ] La VC emitida valida contra un verificador externo estándar de W3C
- [ ] La página pública carga en <1.5 s e incluye Open Graph para compartir en redes
- [ ] La retención mostrada cambia correctamente al consultar en fechas distintas

---

### FASE 5 — Creator economy y experimentación (semanas 11–13)

> **Prompt:**
> "Implementa el motor de asignación aleatoria estratificada de la sección 8.5: cuando un concepto tiene 2+ explicaciones publicadas, 25% del tráfico se asigna al azar dentro del estrato de dominio del usuario y se registra en `experiment_assignments`. Implementa el job nocturno que mide el delta de dominio a 72 h usando únicamente ítems no vistos previamente por ese usuario, y calcula valor agregado con error estándar. Implementa el cálculo de payout con la fórmula de tres componentes, con `computation` JSONB completamente auditable. Construye el dashboard de creador mostrando: valor agregado con intervalo de confianza, tamaño de muestra, comparación contra la mediana del concepto, e ingresos proyectados. Nunca mostrar valor agregado con n<120."

**Criterios de aceptación:**

- [ ] Un test de simulación con efecto conocido inyectado recupera el valor agregado con error <15%
- [ ] Ningún payout se emite sin `computation` auditable línea por línea
- [ ] El dashboard nunca muestra un valor agregado sin potencia estadística
- [ ] La asignación aleatoria es reproducible dado una semilla (para auditoría)

---

### FASE 6 — Offline-first y móvil (semanas 14–16)

> **Prompt:**
> "Convierte la web en PWA instalable con service worker. Implementa persistencia local con Dexie: precargar los siguientes 200 ítems del plan del usuario, permitir una sesión completa de práctica sin red, encolar respuestas y sincronizarlas al reconectar con resolución de conflictos last-write-wins por `response.id` (que se genera en cliente como UUIDv7 para preservar el orden temporal). El cálculo de dominio en cliente debe usar exactamente los mismos módulos de `packages/domain` que el servidor, y el servidor recalcula autoritativamente al sincronizar. Añade indicador visible de estado de sincronización."

**Criterios de aceptación:**

- [ ] Una sesión de 30 ítems completa en modo avión y sincroniza sin pérdida
- [ ] El bundle inicial pesa <220 KB gzip
- [ ] Lighthouse PWA score >90
- [ ] El dominio calculado offline coincide con el del servidor tras sincronizar (test de equivalencia)

---

### FASE 7 — Institucional B2B (semanas 17–19)

> **Prompt:**
> "Construye el módulo institucional: gestión de asientos y cohortes, dashboard para docentes con dominio agregado por tema y estudiante, identificación de estudiantes en riesgo (probabilidad de ingreso <30%), programación de evaluaciones supervisadas, exportación a CSV/XLSX, y branding parcial (logo de la institución + 'con tecnología Diveredu'). Implementa row-level security en Postgres para que una institución solo pueda leer datos de sus asientos activos. Añade un modo de evaluación supervisada: pantalla completa, detección de blur de ventana, ítems nunca vistos, y `integrity_tier='proctored'`."

**Criterios de aceptación:**

- [ ] RLS impide leer datos de otra institución (test explícito de fuga)
- [ ] El dashboard carga con 5,000 estudiantes en <2 s
- [ ] La detección de blur registra eventos correctamente
- [ ] La exportación respeta permisos y anonimiza cuando corresponde

---

### FASE 8 — Escala multi-institución (semanas 20+)

> **Prompt:**
> "Construye el panel de administración de programas: un asistente que permite crear una nueva institución y programa cargando el `exam_blueprint` como JSON validado con Zod, mapear sus materias y temas a conceptos existentes del grafo mediante búsqueda semántica por embedding, y detectar qué conceptos ya tienen cobertura de contenido y cuáles no. El objetivo es que agregar una universidad nueva tome menos de 60 minutos de trabajo humano. Genera un reporte de cobertura: por cada concepto del programa nuevo, cuántos ítems publicados y cuántas explicaciones existen ya en el grafo."

**Criterios de aceptación:**

- [ ] Agregar una universidad completa toma <60 min medidos
- [ ] El mapeo semántico sugiere el concepto correcto en >85% de los casos
- [ ] El reporte de cobertura identifica correctamente los huecos de contenido

---

## 11. SUITE DE EVALUACIÓN — CÓMO SABES QUE FUNCIONA

⚠️ Una edtech sin evaluación rigurosa es una app de entretenimiento. Estas evaluaciones son parte del producto, no un extra.

### 11.1 Validez predictiva (la evaluación que importa más)

```
Hipótesis: el puntaje predicho por Diveredu correlaciona con el puntaje real del examen.

Protocolo:
  1. Predecir puntaje 7 días antes del examen para todos los usuarios activos
  2. Recolectar puntajes reales (públicos en Perú, o autoreportados con verificación)
  3. Calcular: r de Pearson, MAE, calibración de p_admission

Umbrales de aceptación:
  r > 0.75   → sistema válido, se puede vender la predicción
  r 0.60-0.75→ útil pero recalibrar
  r < 0.60   → el modelo de medición está roto, no emitir credenciales
```

🎯 **Este número es tu activo más valioso de marketing y de venta B2B.** "Nuestra predicción correlaciona 0.82 con el examen real" es una frase que ninguna academia puede decir.

### 11.2 Impacto causal (para el año 2)

```
Diseño: comparación de cohortes con emparejamiento por puntaje inicial
  Grupo A: usuarios que completaron >70% de su plan
  Grupo B: usuarios registrados con <10% de completación (control natural)
  Emparejar por: test diagnóstico inicial, colegio de procedencia, meses de preparación

Métrica: diferencia en tasa de ingreso
Umbral de comunicación pública: solo publicar si el intervalo de confianza excluye cero
```

⚠️ **No publiques "X% de nuestros usuarios ingresaron" sin control.** Es la mentira estándar de las academias y te va a costar credibilidad cuando alguien lo audite. Publica el efecto causal o no publiques nada.

### 11.3 Evaluaciones continuas de sistema

| Evaluación                                                | Frecuencia  | Umbral                             |
| --------------------------------------------------------- | ----------- | ---------------------------------- |
| Calibración de ítems: % con a>0.4 y n>200                 | Semanal     | >70% del banco publicado           |
| Fuga de respuesta: prompts adversariales contra el tutor  | Cada deploy | 0 fugas                            |
| Calibración de dominio: mastery predicho vs. acierto real | Semanal     | Brier score <0.18                  |
| Retención predicha vs. observada en repasos               | Mensual     | MAE <0.10                          |
| Falsos positivos de integridad                            | Mensual     | <2% de sesiones legítimas marcadas |
| Recuperación del valor agregado en simulación             | Mensual     | error <15%                         |
| Latencia p95 de `/responses`                              | Continua    | <300 ms                            |
| Deriva del grafo: conceptos huérfanos sin ítems           | Semanal     | <5%                                |

---

# PARTE IV — NEGOCIO

## 12. MODELO DE NEGOCIO

### 12.1 Las cuatro fuentes de ingreso

```
┌────────────────────────────────────────────────────────────────┐
│ 1. PUBLICIDAD (Publicadis)          Día 1 · Todos los usuarios │
│    Inventario: pre-simulacro, pantalla de resultados, feed      │
│    Nunca entre explicación y práctica (rompe el aprendizaje)   │
│    Estimado: S/0.20–0.40 por usuario gratis/mes                │
├────────────────────────────────────────────────────────────────┤
│ 2. SUSCRIPCIÓN B2C                  Mes 3 · 3–8% de usuarios   │
│    Gratis: contenido completo, 15 ítems/día, 1 simulacro/mes   │
│    Pro S/29/mes: ilimitado, repaso espaciado, predicción,      │
│                  tutor socrático, sin ads                       │
│    Meta S/199 hasta el examen: todo + credencial supervisada   │
├────────────────────────────────────────────────────────────────┤
│ 3. LICENCIA INSTITUCIONAL           Mes 6 · el ticket grande   │
│    S/22–35 por estudiante/mes según volumen                     │
│    Incluye dashboard docente, cohortes, evaluación supervisada │
├────────────────────────────────────────────────────────────────┤
│ 4. VERIFICACIÓN DE CREDENCIALES     Año 2 · el negocio real    │
│    API de verificación para empleadores e instituciones         │
│    Freemium por volumen; enterprise con SLA                     │
│    ← ESTE es el negocio tipo Stripe. Los otros tres lo alimentan│
└────────────────────────────────────────────────────────────────┘
```

⚠️ **Por qué el precio Pro es S/29 y no S/39:** la academia cuesta S/200. Un producto digital debe posicionarse como "complemento obvio" (7 veces más barato, decisión sin fricción) y no como "alternativa que debo evaluar" (5 veces más barato, decisión con fricción). PhysicsWallah cobra USD 3.4/mes y tiene 4.5M de suscriptores. El volumen gana.

### 12.2 Unit economics modelados

```
POR USUARIO GRATIS (mensual)
  Ingreso publicitario                         S/  0.30
  Costo de infraestructura                     S/ -0.08
  Costo de inferencia LLM (limitado)           S/ -0.12
  Pago a creadores (parte proporcional)        S/ -0.09
  ────────────────────────────────────────────────────
  Contribución                                 S/  0.01   ← apenas neutro, es correcto

POR SUSCRIPTOR PRO (mensual)
  Ingreso                                      S/ 29.00
  Procesamiento de pago (4.5%)                 S/ -1.31
  Infraestructura                              S/ -0.35
  Inferencia LLM (uso intensivo)               S/ -2.10
  Pago a creadores (30% del ingreso neto)      S/ -7.60
  ────────────────────────────────────────────────────
  Contribución                                 S/ 17.64   margen 61%

  Vida media del suscriptor (test prep)        6.5 meses
  LTV                                          S/114.66
  CAC objetivo (orgánico + referidos)          S/ 18.00
  LTV/CAC                                      6.4 : 1    ✓

POR ASIENTO INSTITUCIONAL (mensual)
  Ingreso                                      S/ 26.00
  Costos directos                              S/ -9.20
  ────────────────────────────────────────────────────
  Contribución                                 S/ 16.80   margen 65%
  Vida media del contrato                      14 meses
  LTV por asiento                              S/235.20
```

### 12.3 Proyección a 36 meses

|                            | M6         | M12        | M18         | M24         | M36           |
| -------------------------- | ---------- | ---------- | ----------- | ----------- | ------------- |
| Universidades cubiertas    | 1          | 6          | 18          | 40          | 120           |
| Usuarios registrados       | 4,000      | 28,000     | 95,000      | 260,000     | 900,000       |
| Usuarios activos mensuales | 1,600      | 11,000     | 38,000      | 104,000     | 360,000       |
| Suscriptores Pro (3.5–6%)  | 60         | 460        | 1,900       | 6,200       | 25,000        |
| Asientos institucionales   | 200        | 1,400      | 5,000       | 16,000      | 55,000        |
| **MRR (S/)**               | **11,300** | **63,700** | **240,000** | **760,000** | **2,850,000** |
| **MRR (USD aprox.)**       | **3,000**  | **17,000** | **64,000**  | **203,000** | **760,000**   |
| **ARR (USD)**              | 36K        | 204K       | 768K        | 2.4M        | 9.1M          |

**Supuestos explícitos:** conversión a Pro del 3.5% subiendo a 6% con madurez de producto; penetración institucional del 12% de las academias por ciudad; ARPU publicitario de S/0.30; crecimiento de nuevas universidades acelerando por el efecto plantilla de la fase 8. **Todo esto es un modelo, no una promesa. Revísalo cada trimestre contra la realidad.**

⚠️ **La estacionalidad no está reflejada en esta tabla.** El MRR real de una sola universidad oscila entre 40% y 160% del promedio según el mes. Solo se aplana con 8+ universidades de calendarios desfasados. **Esa es la razón operativa —no la ambición— por la que la expansión geográfica es obligatoria.**

## 13. GO-TO-MARKET

### 13.1 El playbook de PhysicsWallah adaptado

**Fase A — Audiencia antes que producto (mes 0–2)**

No construyas primero. Construye audiencia primero, como hizo PhysicsWallah con YouTube gratis.

1. Publica **40 videos gratis** en YouTube y TikTok resolviendo preguntas reales de exámenes UNSAAC pasados. Formato: 3–7 minutos, una pregunta, resuelta bien. Título: "UNSAAC 2023 Ordinario — Pregunta 47 (Álgebra)".
2. Cada video termina en: "Practica 20 preguntas como esta gratis en diveredu.com".
3. Meta: 3,000 suscriptores y 500 emails en lista de espera antes de escribir la primera línea de producto.

**Por qué funciona:** el CAC es cero, el contenido es evergreen (los exámenes se repiten), y valida la demanda antes de gastar en desarrollo.

**Fase B — Los 100 fundadores (mes 3)**

100 estudiantes con acceso gratis de por vida a cambio de: usar la app 30 min/día por 3 semanas, subir 15 preguntas cada uno (=1,500 ítems), y dar feedback brutal semanal.

Resultado esperado: banco inicial de ítems, 100 evangelistas, y los primeros datos para calibrar.

**Fase C — Prueba social medible (mes 4–6)**

El día del examen UNSAAC, recolecta resultados. Publica **un solo número honesto**: el coeficiente de correlación entre tu predicción y el resultado real. Si es >0.75, tienes la única prueba de eficacia que existe en el mercado peruano de preparación preuniversitaria.

**Fase D — B2B con datos (mes 6+)**

El pitch a academias no es "somos una app". Es:

> "Sus 400 estudiantes usan la app. Usted ve, en tiempo real, que el 34% de su Aula 3B no domina estequiometría, cuando faltan 51 días. Sabe exactamente qué clase reforzar y a quién llamar. Y cuando termine el ciclo, tiene el dato de cuánto mejoró cada uno. Cuesta S/26 por estudiante al mes, y usted cobra S/200."

Es una herramienta de gestión, no un competidor. Ese encuadre es lo que evita que las academias te bloqueen.

**Fase E — Efecto plantilla (mes 12+)**

Con la fase 8 construida, agregar una universidad cuesta <60 min. La expansión pasa de ser un proyecto a ser una operación. Un embajador local por ciudad (estudiante que ingresó, S/500/mes) hace el resto.

### 13.2 Bucles de crecimiento

```
BUCLE 1 · CONTENIDO
Más estudiantes → más fichas digitalizadas → mejor banco de ítems
→ mejor calibración → mejor predicción → más estudiantes
Fricción: calidad de las contribuciones. Mitiga: control estadístico automático.

BUCLE 2 · CREADORES
Mejor pago por resultados → mejores profesores migran → mejores explicaciones
→ estudiantes aprenden más → más suscriptores → más pool de pago → mejor pago
Fricción: necesita volumen para tener potencia estadística. Mitiga: componente base
          por exposición para sostener a creadores nuevos.

BUCLE 3 · CREDENCIAL
Más credenciales emitidas → más verificaciones consultadas → más instituciones
la reconocen → la credencial vale más → más estudiantes la quieren → más emisión
Fricción: arranque frío de reconocimiento. Mitiga: empezar por academias aliadas
          que ya confían en ti por el bucle B2B.

BUCLE 4 · VIRALIDAD SOCIAL
Predicción compartible ("mi probabilidad de ingreso subió a 81%") → amigos se
registran → compiten en tablas de posiciones por colegio → más usuarios
Fricción: compartir puntajes bajos avergüenza. Mitiga: compartir el DELTA de
          mejora, no el nivel absoluto.
```

## 14. FOSO COMPETITIVO — POR QUÉ NO TE COPIAN

| #   | Foso                                        | Tiempo para replicar | Por qué                                                                                        |
| --- | ------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------- |
| 1   | **Banco de ítems calibrado**                | 18–24 meses          | Necesitas ~200 respuestas reales por ítem. No se puede generar sintéticamente ni comprar.      |
| 2   | **Datos de valor agregado por explicación** | 24–36 meses          | Requiere volumen de usuarios para potencia estadística. Un competidor nuevo no lo tiene.       |
| 3   | **Grafo de conceptos curados y mapeados**   | 12–18 meses          | Trabajo de curación acumulativo. Cada universidad añadida lo profundiza.                       |
| 4   | **Red de aceptación de credenciales**       | 36+ meses            | Es un efecto de red puro. Cada institución que acepta la credencial hace más difícil competir. |
| 5   | **Validez predictiva demostrada**           | 12+ meses            | Necesitas ciclos completos de examen para probarla. El tiempo no se acelera con dinero.        |
| 6   | **Relaciones institucionales locales**      | 12–24 meses          | 143 universidades en Perú, miles en LatAm. Trabajo de campo, no de software.                   |
| 7   | **Contenido comunitario acumulado**         | 18+ meses            | Es un efecto de red de contribuciones.                                                         |

⚠️ **Lo que NO es un foso:** el código, el diseño, los videos, la marca, las features. Todo eso se copia en 3 meses. **Nunca inviertas en defender lo copiable.**

## 15. RIESGOS — HONESTOS

| Riesgo                                                   | Probabilidad | Impacto   | Mitigación                                                                                          |
| -------------------------------------------------------- | ------------ | --------- | --------------------------------------------------------------------------------------------------- |
| **Ejecución: el fundador se dispersa entre 5 proyectos** | **Alta**     | **Fatal** | Esta es la amenaza #1, mayor que cualquier competidor. Decisión explícita de foco antes de empezar. |
| Google lanza preparación de exámenes localizada          | Baja         | Alto      | No es rentable para ellos por universidad. Pero si pasa, tu foso es la credencial, no el contenido. |
| Conversión freemium <2%                                  | Media        | Alto      | Duolingo llegó a 12% en 10 años. Modela con 3.5%. Si es <2%, prueba pago único hasta el examen.     |
| Estacionalidad hunde el flujo de caja                    | **Alta**     | Medio     | Expandir a universidades con calendarios desfasados. Contratos B2B anuales.                         |
| Contenido comunitario de mala calidad                    | Media        | Alto      | El control estadístico de ítems (a<0.4 → retiro automático) es la defensa principal.                |
| Academias te bloquean                                    | Media        | Medio     | Posicionar como herramienta de gestión para ellas, no como competidor. Cerrar 2 aliadas temprano.   |
| Fraude devalúa la credencial                             | Media        | **Fatal** | El motor de integridad y los tiers de verificación no son opcionales. Sin ellos no hay negocio.     |
| Costo de inferencia LLM erosiona el margen               | Alta         | Medio     | Pistas pregeneradas (no en runtime), límites por tier, modelos pequeños para tareas simples.        |
| Predicción con baja correlación destruye credibilidad    | Media        | Alto      | No publicar la predicción hasta validar r>0.70 en un ciclo real.                                    |

## 16. LO QUE **NO** SE CONSTRUYE

Tan importante como la lista de features. Cada uno de estos es una trampa conocida:

| No construir                                          | Por qué                                                                                |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| ❌ Marketplace de cursos completos                    | Coursera+Udemy tiene 290M de usuarios y decrece. Ese negocio se acabó.                 |
| ❌ Chatbot que da respuestas                          | Es el modelo Chegg. Perdió USD 14B. Y la evidencia dice que daña al estudiante (-17%). |
| ❌ Clases en vivo                                     | No escala, no es asíncrono, y contradice toda tu tesis de producto.                    |
| ❌ Red social general                                 | Los foros abiertos generan moderación infinita sin valor de aprendizaje.               |
| ❌ App nativa antes de la fase 6                      | PWA cubre el 95% del caso de uso a una fracción del costo.                             |
| ❌ Certificaciones sin verificación de integridad     | Un certificado falsificable destruye el activo entero.                                 |
| ❌ Expansión a otras verticales antes del mes 18      | La razón #1 de muerte de startups no es la competencia, es la dispersión.              |
| ❌ Contenido propio a escala                          | Duolingo publica 20,500 unidades por trimestre con IA. No compitas produciendo.        |
| ❌ Levantar capital antes de tener validez predictiva | Con r>0.75 demostrado levantas al doble de valuación.                                  |

---

## 17. LAS 5 PREGUNTAS QUE DEFINEN SI ESTO EXISTE

Ninguna es técnica. Todas son de ejecución.

1. **¿Vas a pausar formalmente Buscadis, Publicadis, NÚCLEO y Vectorify durante 18 meses, o Diveredu va a ser el sexto proyecto simultáneo?** El blueprint anterior asume dedicación completa. Con 20% de tu tiempo, la fase 4 llega en el mes 30 y el mercado ya no existe.

2. **¿Puedes publicar 40 videos gratis en YouTube en los próximos 60 días, antes de escribir código?** PhysicsWallah construyó una empresa de USD 5.2B empezando exactamente así. Si la respuesta es no, el problema no es el producto.

3. **¿Tienes acceso real a 100 estudiantes preU de Cusco esta semana?** Sin ellos no hay banco de ítems, no hay calibración, no hay nada. El primer activo del sistema es humano, no técnico.

4. **¿Qué haces cuando el mes 8 tengas 600 usuarios y 14 suscriptores pagando S/29?** Eso es lo estadísticamente probable. La pregunta no es si va a pasar, es si vas a seguir en el mes 9.

5. **¿Estás dispuesto a no publicar ninguna cifra de eficacia hasta tener validez predictiva medida contra un examen real?** Es la diferencia entre construir un activo de credibilidad de 10 años y otra academia digital más.

---

## APÉNDICE A — ARCHIVO DE CONFIGURACIÓN DE UNIVERSIDAD (plantilla)

```yaml
# config/institutions/unsaac.yaml
institution:
  slug: unsaac
  name: Universidad Nacional de San Antonio Abad del Cusco
  kind: university
  country: PE
  region: Cusco

programs:
  - slug: grupo-a
    name: Grupo A — Ingenierías y Ciencias
    admission_mode: ordinario
    exam_blueprint:
      total_items: 200
      duration_min: 180
      options_per_item: 5
      scoring: { correct: 20, wrong: -1.125, blank: 0 }
      sections:
        - subject: matematica
          items: 40
          concept_tags: [algebra, geometria, trigonometria, aritmetica, razonamiento-matematico]
        - subject: fisica
          items: 30
          concept_tags: [mecanica, calor, ondas, electricidad, moderna]
        - subject: quimica
          items: 30
          concept_tags: [materia, enlace, estequiometria, soluciones, organica]
        - subject: biologia
          items: 25
          concept_tags: [celula, genetica, ecologia, anatomia]
        - subject: comunicacion
          items: 40
          concept_tags: [comprension-lectora, gramatica, ortografia, literatura]
        - subject: sociales
          items: 35
          concept_tags: [historia-peru, historia-universal, geografia, civica, economia, filosofia]
    historical_cutoffs:
      - { year: 2024, period: I, cutoff: 148.2, admitted: 812 }
      - { year: 2024, period: II, cutoff: 151.7, admitted: 798 }
      - { year: 2025, period: I, cutoff: 145.9, admitted: 834 }
    exam_dates:
      - 2027-03-14
      - 2027-09-12

  - slug: grupo-b
    name: Grupo B — Ciencias Sociales
    # ...
```

**Agregar una universidad nueva = escribir uno de estos archivos + mapear conceptos. Objetivo: 60 minutos.**

---

## APÉNDICE B — ORDEN DE CONSTRUCCIÓN PARA CLAUDE CODE

Copia este bloque como primer mensaje de tu sesión de Claude Code:

```
Voy a construir Diveredu, una plataforma de verificación de aprendizaje.
Adjunto el blueprint completo (02-DIVEREDU-BLUEPRINT-DISRUPCION.md).

Reglas no negociables para todo el proyecto:
1. TypeScript estricto: strict, noUncheckedIndexedAccess, no `any`.
2. La lógica de dominio vive en packages/domain como funciones puras sin I/O,
   con cobertura de tests >80% y property-based tests con fast-check.
3. `correct_option` y `rationale` NUNCA salen de la base hacia el cliente
   antes de que el usuario responda. Hay un test de integración que lo verifica
   en cada deploy.
4. El servicio de tutor recibe un tipo SafeItem que por construcción no puede
   contener la respuesta.
5. La tabla `responses` es append-only. Sin UPDATE, sin DELETE. Particionada por mes.
6. Ningún parámetro psicométrico se escribe a mano. Todos se aprenden de datos.
7. Valida con Zod en toda frontera de entrada.
8. Cada fase se entrega con sus criterios de aceptación cumplidos y verificados.

Empieza por la FASE 0 de la sección 10. Antes de escribir código, muéstrame
el plan de archivos que vas a crear y espera mi confirmación.
```

---

_Documento maestro Diveredu · 27 de julio de 2026 · Basado en el estado del arte documentado en 01-ESTADO-DEL-ARTE-EDTECH-2026.md_
