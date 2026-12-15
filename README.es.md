# express-validator-regex-timeout-sm (español)

[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/17459/badge)](https://www.bestpractices.dev/projects/17459)
[![OpenSSF Baseline](https://www.bestpractices.dev/projects/17459/baseline)](https://www.bestpractices.dev/projects/17459/baseline-2)
[![Socket Badge](https://badge.socket.dev/npm/package/express-validator-regex-timeout-sm/1.0.12)](https://badge.socket.dev/npm/package/express-validator-regex-timeout-sm/1.0.12)

**Validación con expresiones regulares protegida contra ReDoS para
[express-validator](https://express-validator.github.io/).** Ejecuta tus patrones con un límite de
tiempo, ya sea de forma síncrona con `node:vm` o asíncrona en un pool de *worker threads*, para que
una entrada maliciosa no congele tu servidor Node.js.

🌐 **Página de presentación:** [https://smejia11.github.io/express-validator-regex-timeout-sm-page/](https://smejia11.github.io/express-validator-regex-timeout-sm-page/)

```js
const { body } = require('express-validator');
const { regexTimeoutAsync } = require('express-validator-regex-timeout-sm');

app.post('/users', body('username').custom(regexTimeoutAsync(/[a-z0-9_]{3,16}/)), handler);
```

Sin dependencias en tiempo de ejecución · CommonJS y ESM · tipos de TypeScript incluidos · Node.js ≥ 20

> La referencia completa de la API está en el [README en inglés](README.md#api-reference).

## El problema: ReDoS

El motor de expresiones regulares de V8 (el que usa Node.js) trabaja con *backtracking*. Algunos
patrones, sobre todo los cuantificadores anidados como `(a+)+` o las alternativas que se solapan
como `(a|aa)*`, necesitan un número exponencial de pasos con ciertas entradas que **no** coinciden.
Esto se llama *backtracking catastrófico*. Si un atacante puede enviar esa entrada, provoca una
**denegación de servicio por expresión regular (ReDoS)**,
[CWE-1333](https://cwe.mitre.org/data/definitions/1333.html).

Tiempo medido para `/^(a+)+$/.test('a'.repeat(n) + '!')` con [`bench/run.js`](bench/run.js)
(Node.js 22, máquina en la nube con 4 vCPU; ver [docs/BENCHMARK.md](docs/BENCHMARK.md)):

| n (caracteres) | 20 | 22 | 24 | 26 |
|---|---|---|---|---|
| tiempo | 6 ms | 24 ms | 96 ms | 404 ms |

Cada carácter extra duplica más o menos el tiempo: con 40 caracteres serían horas. Los valores
absolutos dependen de la máquina; el crecimiento no.

Node.js ejecuta tu JavaScript en **un único event loop**. Mientras la regex hace backtracking, el
proceso no puede hacer nada más: todas las demás peticiones, timers y health checks esperan. Una
sola petición corta puede tumbar el servidor, y en Kubernetes la *liveness probe* puede empezar a
reiniciar los pods.

El `matches()` de express-validator (y cualquier `regex.test()` de tu código) ejecuta la expresión
directamente en el event loop, sin límite de tiempo.

## Cómo lo resuelve

Cada validador aplica varias capas independientes (defensa en profundidad), en este orden:

1. **Lista blanca de tipos**: solo se evalúan strings. Los arrays (`?q=a&q=b`), los objetos
   (`{"$ne": ""}`), los números y `undefined` se rechazan en lugar de convertirse a texto.
2. **Límite de longitud**: `maxLength` (1000 por defecto) se comprueba *antes* de ejecutar la regex.
3. **Coincidencia completa por defecto**: el patrón se envuelve como `^(?:patrón)$`. Así se evitan
   los dos errores clásicos: olvidar las anclas y la trampa de precedencia de `^a|b$`.
4. **Límite de tiempo** (`timeoutMs`, 50 ms por defecto):
   - `regexTimeout()` usa el `timeout` de `node:vm`, que interrumpe el motor de regex;
   - `regexTimeoutAsync()` la ejecuta en un worker que se termina si se pasa del tiempo, así que el
     event loop nunca se bloquea.
5. **Falla de forma segura** (*fail closed*): un timeout, una cola llena o un worker caído
   **rechazan** el valor. Los mensajes son genéricos (nunca incluyen la entrada ni el patrón) y los
   hooks de monitoreo reciben la *longitud* de la entrada, nunca su contenido.

Las opciones se validan al crear el validador (opciones desconocidas, patrones inválidos, flags
peligrosos), así que los errores aparecen al arrancar y no con la primera petición.

## Instalación

```sh
npm install express-validator-regex-timeout-sm
```

## ¿Síncrono o asíncrono?

| | `regexTimeout()` (síncrono) | `regexTimeoutAsync()` (asíncrono) |
|---|---|---|
| Dónde corre la regex | hilo principal, dentro de `node:vm` | un worker de un pool |
| Event loop durante un ataque | bloqueado hasta `timeoutMs` por valor | nunca se bloquea |
| Costo por validación ([medido](docs/BENCHMARK.md)) | ≈ 0,1 ms | ≈ 0,05 ms con el worker ya iniciado |
| Costo de arranque | ninguno | ≈ 25–50 ms por worker (primer uso o tras un timeout) |
| Recomendado para | herramientas internas, scripts, poco tráfico | endpoints públicos |

## Alternativas: RE2 y el motor lineal de V8

Un timeout limita el daño; un **motor de tiempo lineal** elimina el backtracking catastrófico.
Las dos opciones son válidas, para situaciones distintas:

| | Este paquete | [`re2`](https://www.npmjs.com/package/re2) (bindings de Google RE2) | Motor lineal de V8 (`--enable-experimental-regexp-engine`) |
|---|---|---|---|
| Cómo protege | límite de tiempo y de longitud, falla cerrado | coincidencia en tiempo lineal, sin backtracking | coincidencia en tiempo lineal para regex con la bandera `l` |
| Sintaxis de regex de JavaScript | **toda** (el mismo motor que `RegExp`) | sin backreferences, lookahead ni lookbehind | sin backreferences ni lookahead; rechaza otras funciones (ver abajo) |
| Costo de una entrada maliciosa | hasta `timeoutMs` por valor (síncrono: hilo principal; asíncrono: un worker) | proporcional a la longitud | proporcional a la longitud |
| Instalación | JavaScript puro, cero dependencias | addon nativo: descarga un binario precompilado o compila con `node-gyp` | incluido en Node.js, pero requiere una bandera de V8 para todo el proceso |
| Estado | API estable (SemVer) | maduro y muy usado | bandera experimental de V8 |
| Ideal para | conservar los patrones existentes, patrones de configuración, express-validator | patrones nuevos bajo tu control, mucho volumen, cuando puedes instalar un addon nativo | experimentos; no recomendado en producción |

Comprobado en Node.js 22 con `re2` 1.27.2 (los scripts no están incluidos; puede cambiar en otras
versiones):

- `re2` y la bandera `l` rechazaron `(a)\1` y `(?=a)a` al crear la regex. `re2` también rechazó
  `(?<=a)b`; la bandera `l` lo aceptó, pero rechazó `\p{L}+` con la bandera `u`.
- `new RE2(...)` no es una instancia de `RegExp`: el código que comprueba `instanceof RegExp` la
  trata distinto.
- `--enable-experimental-regexp-engine-on-excessive-backtracks` solo cambia al motor lineal en los
  patrones que este soporta: `/^((a+)+)\1?$/` con 26 `a` y un `!` tardó unos 4,6 s, mientras que
  este paquete lo cortó en el timeout de 50 ms.

**Regla práctica:** si tus patrones caben en la sintaxis de RE2 y puedes instalar un addon nativo,
prefiere `re2`: resuelve el problema en lugar de acotarlo. Usa este paquete cuando necesites toda la
sintaxis de regex de JavaScript, no puedas reescribir o auditar cada patrón, o quieras una
dependencia en JavaScript puro. En ambos casos, sigue escribiendo patrones sin cuantificadores
anidados.

## Casos de uso principales

```js
const { body, query, checkSchema, validationResult } = require('express-validator');
const {
  regexTimeout,
  regexTimeoutAsync,
  createRegexWorkerPool,
} = require('express-validator-regex-timeout-sm');

// 1. Campo del body (crea el validador una sola vez y reutilízalo)
const isUsername = regexTimeoutAsync(/[a-z0-9_]{3,16}/, { maxLength: 16 });
app.post('/users', body('username').custom(isUsername), handler);

// 2. Query string: ?q=a&q=b llega como array y se rechaza
app.get('/search', query('q').custom(regexTimeout(/[\p{L}\p{N} ]{1,50}/u, { maxLength: 50 })), handler);

// 3. Cada elemento de un array
app.post('/posts', body('tags.*').custom(regexTimeoutAsync(/[a-z0-9-]{2,30}/)).withMessage('Etiqueta inválida'), handler);

// 4. checkSchema()
app.post('/signup', checkSchema({
  email: { custom: { options: regexTimeoutAsync(/[^@\s]+@[^@\s]+\.[a-z]{2,}/i, { maxLength: 254 }) } },
}, ['body']), handler);

// 5. Mensajes propios (genéricos: nunca repitas el valor enviado)
const isPhone = regexTimeout(/\+?[0-9]{7,15}/, {
  messages: { noMatch: 'Número de teléfono inválido', timeout: 'No se pudo validar a tiempo' },
});

// 6. Detectar intentos de ReDoS y responder 503 si no se pudo validar
const isCode = regexTimeoutAsync(/[A-Z0-9]{8}/, {
  // info.path puede traer texto del cliente (con body('items.*'), las claves que envió); llega
  // escapado (caracteres de control, invisibles y bidireccionales como \uXXXX) y cortado a 200
  // caracteres, listo para el log. No registres `meta`: meta.req trae el valor sin escapar.
  onTimeout: (info) => logger.warn({ campo: info.path, longitud: info.inputLength }, 'Posible ReDoS'),
  onUnavailable: (info, meta) => { meta.req.validationUnavailable = true; },
});
app.post('/redeem', body('code').custom(isCode), (req, res) => {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    // No devuelvas `value`: express-validator incluye ahí la entrada original.
    const errors = result.array().map(({ msg, path, location }) => ({ msg, path, location }));
    return res.status(req.validationUnavailable ? 503 : 400).json({ errors });
  }
  // ...
});

// 7. Pool dedicado para endpoints expuestos a usuarios anónimos
const pool = createRegexWorkerPool({ size: 2, maxQueue: 50, maxWaitMs: 500 });
pool.warmup(); // opcional: arranca los workers antes de recibir tráfico (devuelve una promesa)
const isSlug = regexTimeoutAsync(/[a-z0-9]+(?:-[a-z0-9]+)*/, { pool });

// 8. Apagado ordenado
process.on('SIGTERM', () => server.close(() => pool.close()));
```

### Con Joi

Los validadores son funciones normales, así que también sirven como reglas de Joi. El adaptador
completo (`joiPattern` y `joiPatternAsync`, probado con Joi 18 en `test/joi`) está en el
[caso de uso 18 del README en inglés](README.md#18-joi). Se usa así:

```js
const userSchema = Joi.object({
  // Regla síncrona: funciona con schema.validate().
  username: Joi.string().required().custom(joiPattern(/[a-z0-9_]{3,16}/, { maxLength: 16 })),
  // Regla asíncrona (pool de workers): exige validateAsync().
  sku: Joi.string().external(joiPatternAsync(/[A-Z]{3}-\d{4}/, { maxLength: 8 })),
});
```

- **Nunca pases `regexTimeoutAsync()` a `.custom()`:** Joi no espera promesas ahí y aceptaría
  cualquier valor. Usa `.custom()` con `regexTimeout()`, o `.external()` con `regexTimeoutAsync()`.
- Las reglas `.external()` solo corren con `validateAsync()`, después de que pasan todas las demás
  reglas, y también corren cuando falta la clave (por eso el adaptador deja pasar `undefined`).
- Los errores de Joi guardan el valor en `details[].context.value`: registra o devuelve
  `err.message`, que no lo incluye.

En el [README en inglés](README.md#use-cases) hay 18 casos de uso: parámetros de ruta, headers,
cookies, `.bail()`, patrones desde configuración, `fullMatch: false`, Unicode, uso sin
express-validator, pruebas, TypeScript y Joi.

## Modelo de seguridad y limitaciones

- **Protege contra entradas maliciosas, no contra patrones maliciosos.** Los patrones deben
  escribirlos los desarrolladores o venir de configuración confiable. **Nunca** construyas un
  patrón con datos del usuario.
- `node:vm` **no es un sandbox de seguridad** y aquí no se usa como tal: solo se aprovecha su
  `timeout`.
- El modo síncrono sigue gastando hasta `timeoutMs` de CPU del hilo principal por cada valor
  malicioso. En endpoints públicos usa `regexTimeoutAsync()` y añade rate limiting.
- El timeout es una mitigación, no la solución de fondo: evita los cuantificadores anidados y las
  alternativas que se solapan, o usa un motor lineal como RE2 (ver
  [Alternativas](#alternativas-re2-y-el-motor-lineal-de-v8)).
- `maxLength` cuenta unidades UTF-16 (`string.length`): un emoji cuenta como 2.

## Prácticas de seguridad del proyecto

El proyecto aplica las recomendaciones de la [OpenSSF](https://openssf.org/) que se enseñan en el
curso *Developing Secure Software (LFD121)* de la Linux Foundation. El detalle está en
[docs/SECURITY-PRACTICES.md](docs/SECURITY-PRACTICES.md), y las políticas sobre secretos, hallazgos
de análisis de dependencias y de análisis estático, y VEX, en
[docs/SECURITY-POLICIES.md](docs/SECURITY-POLICIES.md). Los roles y quién tiene acceso a qué están en
[GOVERNANCE.md](GOVERNANCE.md). El argumento de por qué se cumplen los requisitos de seguridad está en
[docs/ASSURANCE-CASE.md](docs/ASSURANCE-CASE.md) y los planes para el próximo año en
[ROADMAP.md](ROADMAP.md). El modelo de amenazas (activos, fronteras de
confianza y qué queda dentro y fuera del alcance) está en [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).

Para reportar una vulnerabilidad, sigue [SECURITY.md](SECURITY.md) (de forma privada, nunca en un
issue público).

## Documentación para agentes de IA y auditores

**Agentes de IA.** Las instrucciones para agentes de IA de programación están en
[AGENTS.md](AGENTS.md), con el formato que mantiene la [Agentic AI Foundation](https://agents.md/) de
la Linux Foundation: estructura del proyecto, comandos, reglas, estilo de código, pruebas, pull
requests, releases y seguridad. Claude Code lee `AGENTS.md` desde el 2026-09-18 (versión 2.1.277);
[CLAUDE.md](CLAUDE.md) solo dice `See @AGENTS.md`, para versiones anteriores, así todas las
instrucciones quedan en un solo lugar portable.

**Auditores.** Dónde están las respuestas a la lista de documentación de
[0xkato (2024), *Get ready for an audit*](https://www.0xkato.xyz/Get-ready-for-an-audit/):

| Pregunta | Respuesta en este repositorio |
| --- | --- |
| ¿Los comentarios del código están al día? | La API pública está documentada con JSDoc en [`lib/index.d.ts`](lib/index.d.ts), cuyo uso `npm run test:types` comprueba con TypeScript desde CommonJS y ESM. Los comentarios de implementación están en `lib/`. |
| ¿De qué dependencias de terceros depende el código? | Ninguna en runtime (lo comprueba una prueba). Solo de desarrollo: `eslint`, `express`, `express-validator`, `fast-check`, `joi`, `typescript`, cada una aprobada por el maintainer en `.github/allowed-dependencies.json` (`npm run check:deps` rechaza cualquier otra). Ver [Supply chain](docs/SECURITY-PRACTICES.md#2-supply-chain). |
| ¿Hay una visión general de la arquitectura? | [Modelo de amenazas, sección 1](docs/THREAT-MODEL.md#1-system-context) (diagrama) y [Cómo lo resuelve](#cómo-lo-resuelve). |
| ¿Están mapeados el flujo de datos y el ciclo de vida? | Flujo de datos: el diagrama de la [sección 1](docs/THREAT-MODEL.md#1-system-context) y las [fronteras de confianza](docs/THREAT-MODEL.md#4-trust-boundaries). Ciclo de vida de una validación: las cinco capas de [Cómo lo resuelve](#cómo-lo-resuelve). Ciclo de vida de un release: [docs/RELEASING.md](docs/RELEASING.md). |
| ¿Están claros los mecanismos de control de acceso? | La librería corre dentro del proceso de la aplicación y no tiene control de acceso propio. Quién puede cambiarla y publicarla: [checklist del maintainer](docs/SECURITY-PRACTICES.md#6-maintainer-checklist-settings-outside-the-repository) (2FA, ruleset de `main`, entorno `Npm` con aprobación manual, trusted publishing de npm). |
| ¿Hay evaluación de riesgos y modelo de amenazas? | [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md): activos, actores, fronteras de confianza, amenazas con mitigaciones y pruebas, y qué queda dentro y fuera del alcance. |
| ¿Hay una lista de los problemas conocidos con explicación? | [Pendientes](docs/THREAT-MODEL.md#9-open-items), [problemas pasados](docs/THREAT-MODEL.md#7-past-issues-grouped), [Modelo de seguridad y limitaciones](#modelo-de-seguridad-y-limitaciones) y los [issues de GitHub](https://github.com/Smejia11/express-validator-regex-timeout-sm/issues). |

La documentación escrita con IA la revisa el maintainer antes del merge, y se escribe de abajo
hacia arriba (código y tipos, luego `docs/`, luego este README) para que cada nivel se apoye en el
anterior, como recomienda [Wheeler (2026)](https://openssf.org/blog/2026/01/05/ai-software-development-security-tips-and-the-future-part-2/).

## Usado en

Proyectos del mismo autor que usan el paquete, cada uno con el problema que cerró y pruebas que
fallaban antes del cambio:

| Proyecto | Qué valida | Cómo |
| --- | --- | --- |
| [ApiGateway](https://github.com/Smejia11/ApiGateway) ([#8](https://github.com/Smejia11/ApiGateway/pull/8)) | El header `X-Request-Id`, que se devuelve en la respuesta, se reenvía a los servicios y se escribe en los logs (CWE-117) | `regexTimeout()` llamado directamente, sin express-validator; un id rechazado se reemplaza por un UUID nuevo |
| [QueueApi](https://github.com/Smejia11/QueueApi) ([#5](https://github.com/Smejia11/QueueApi/pull/5)) | Nombres de cola, tarea e id en el cuerpo y en la ruta; el nombre de cola se reflejaba, sin límite, en un 404 y en los logs | `regexTimeout()` dentro de una regla `custom` de Joi, así el proyecto conserva Joi; los mensajes de error nunca repiten el valor |

Los dos patrones son allowlists lineales, así que ahí el límite de tiempo es defensa en profundidad:
lo que aporta el paquete es la política completa de fallo cerrado (tipo, longitud antes de la regex,
coincidencia completa, mensajes sin el valor) en una sola llamada.

Licencia [MIT](LICENSE) © Santiago Mejía Oquendo
