import type { CommandSpec, EngineInterface, On, PluginOptions, SettingsSource } from 'claude-code';

const COMMAND = 'gyu-kit';
export const featuresCommand: CommandSpec = {
  name: COMMAND,
  description: 'Show the gyu-kit features, or turn one on or off',
  argumentHint: '[<feature> on|off global|project|local]',
  immediate: true,
};

export type Feature = 'ysk' | 'ledger' | 'compact' | 'bash';
const FEATURES: Record<Feature, { env: string; about: string }> = {
  ysk: { env: 'GYU_KIT_YSK', about: 'hand You should know notes to the agent' },
  ledger: { env: 'GYU_KIT_LEDGER', about: 'keep dead ends and references through compactions' },
  compact: { env: 'GYU_KIT_COMPACT', about: 'let the agent compact between two tasks' },
  bash: { env: 'GYU_KIT_BASH', about: 'send fixable rm confirmations back to the agent' },
};
const isFeature = (name: string): name is Feature => Object.hasOwn(FEATURES, name);

// `$.env` only accepts names that are spelled out in the call.
function readEnv($: EngineInterface, feature: Feature) {
  switch (feature) {
    case 'ysk':
      return $.env.get('GYU_KIT_YSK');
    case 'ledger':
      return $.env.get('GYU_KIT_LEDGER');
    case 'compact':
      return $.env.get('GYU_KIT_COMPACT');
    case 'bash':
      return $.env.get('GYU_KIT_BASH');
  }
}

/**
 * What `/gyu-ysk` chose for this session. It is not an environment variable, because Claude Code sets those afresh whenever a
 * settings file changes, for example when a permission is allowed for good.
 */
async function sessionChoice($: EngineInterface, feature: Feature) {
  return feature === 'ysk' ? (await $.state.get({ plugin: 'gyu-kit', key: 'ysk' })).value : undefined;
}

/**
 * Whether a feature is on. The plugin option is the global default. An environment variable, normally the `env` of a
 * settings file, overrides it with `on` or `off`: Claude Code does not read plugin options from project settings.
 */
export async function isOn($: EngineInterface, feature: Feature, options: PluginOptions) {
  const here = (await sessionChoice($, feature)) ?? (await readEnv($, feature));

  return here === 'on' || (here !== 'off' && options[feature] === true);
}

// The built-in plugin whose notes `ysk` hands over. It is off by default, and sessions that cannot use it do not list it at all.
const YOU_SHOULD_KNOW = 'cc-plugin-you-should-know';
const YOU_SHOULD_KNOW_STATES = {
  enabled: 'on',
  disabled: `off. Turn it on with /plugin enable ${YOU_SHOULD_KNOW}@builtin`,
  failed: 'failed to load. Check it in /plugin',
  missing: 'not available in this session. See https://code.claude.com/docs/en/interactive-mode#you-should-know-suggestions',
};

/** Whether You should know is on, and its state in words. Undefined if the list of plugins cannot be read. */
export async function youShouldKnow($: EngineInterface) {
  const { value: plugins } = await $.state.get({ plugin: 'engine', key: 'plugins' });
  if (plugins === undefined) return undefined;
  const state = plugins.find(({ name }) => name === YOU_SHOULD_KNOW)?.state ?? 'missing';

  return { isEnabled: state === 'enabled', text: YOU_SHOULD_KNOW_STATES[state] };
}

// Settings that can carry the variable, strongest first.
const LAYERS: readonly { source: SettingsSource; label: string }[] = [
  { source: 'policy', label: 'managed settings' },
  { source: 'flag', label: '--settings' },
  { source: 'local', label: '.claude/settings.local.json' },
  { source: 'project', label: '.claude/settings.json' },
  { source: 'user', label: 'env in ~/.claude/settings.json' },
];
const SCOPES = { project: '.claude/settings.json', local: '.claude/settings.local.json' };
const isFileScope = (scope: string): scope is keyof typeof SCOPES => Object.hasOwn(SCOPES, scope);

const USAGE = `Usage: /${COMMAND} <${Object.keys(FEATURES).join('|')}> <on|off> <global|project|local>
  global   every project
  project  this project, in ${SCOPES.project} (shared through git)
  local    this project, in ${SCOPES.local} (only you)`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The settings sources that turn the feature on or off, strongest first. Any other value has no effect. */
async function layersOf($: EngineInterface, name: string) {
  const layers = await Promise.all(
    LAYERS.map(async (layer) => {
      const { env } = await $.settings.read({ source: layer.source });

      return { ...layer, value: isRecord(env) ? env[name] : undefined };
    }),
  );

  return layers.filter(({ value }) => value === 'on' || value === 'off');
}

async function status($: EngineInterface, options: PluginOptions) {
  const rows = await Promise.all(
    Object.entries(FEATURES).map(async ([name, { env, about }]) => {
      const feature = name as Feature;
      const here = await readEnv($, feature);
      const [strongest] = await layersOf($, env);
      const isSetHere = here === 'on' || here === 'off';
      const from =
        (await sessionChoice($, feature)) !== undefined
          ? 'this session'
          : isSetHere
            ? strongest?.value === here
              ? strongest.label
              : `${env} in the environment`
            : options[feature] === true
              ? 'global'
              : 'default';

      return `${feature.padEnd(8)}${((await isOn($, feature, options)) ? 'on' : 'off').padEnd(5)}${about} (${from})`;
    }),
  );

  return ['Features in this project:', ...rows, '', USAGE].join('\n');
}

/**
 * Sets one variable in the `env` of a settings file, creating the file if there is none. Other values stay as they are.
 * Returns whether the file is new, and where it really is.
 */
async function writeEnv($: EngineInterface, path: string, name: string, value: string) {
  // Follows a link: settings files are often linked from elsewhere, and a write to the link itself is refused.
  const target = await $.fs.stat(path, { resolve: true }).then(
    ({ realPath }) => realPath ?? path,
    () => path,
  );
  const file = await $.fs.stat(target).catch(() => undefined);
  const text = file === undefined ? '{}' : await $.fs.read(target);
  const settings: unknown = JSON.parse(text);
  if (!isRecord(settings) || (settings.env !== undefined && !isRecord(settings.env))) throw new Error('it does not hold a settings object');
  const indent = /^[ \t]+(?=")/m.exec(text)?.[0] ?? 2;
  const next = `${JSON.stringify({ ...settings, env: { ...settings.env, [name]: value } }, null, indent)}\n`;
  // Writes only if nobody changed the file since it was read; 0 stands for a file that does not exist yet.
  const { isSet } = await $.fs.write(target, next, { ifVersion: file?.version ?? 0 });
  if (!isSet) throw new Error('it changed at the same time, try again');

  return { isNew: file === undefined, target };
}

/** `/gyu-kit`: shows every feature, and turns one on or off for all projects or for this one. */
export const features = (on: On, options: PluginOptions) => {
  on('command.run', { command: COMMAND }, async ($, e) => {
    const say = (text: string) => ({ text, isTextDisplayOnly: true as const });
    const [feature = '', value = '', scope = '', ...rest] = e.args.trim().split(/\s+/);
    if (feature === '') return say(await status($, options));
    if (!isFeature(feature) || (value !== 'on' && value !== 'off') || rest.length > 0) return say(USAGE);

    const { env } = FEATURES[feature];
    const notices: string[] = [];
    if (scope === 'global') {
      const { deny } = await $.config.set({ key: `${$.plugin.name}.${feature}`, value: value === 'on' });
      if (deny !== undefined) return say(`Not changed: ${deny}`);
    } else if (isFileScope(scope)) {
      try {
        const root = await $.session.root();
        const { isNew, target } = await writeEnv($, `${root}/${SCOPES[scope]}`, env, value);
        if (!target.endsWith(`/${SCOPES[scope]}`))
          notices.push(`That file is a link to ${target}, so every project linked to it changes too.`);
        if (isNew && scope === 'local') notices.push(`Created ${SCOPES.local}. Make sure git ignores it.`);
      } catch (error) {
        return say(`Not changed: could not update ${SCOPES[scope]} (${error instanceof Error ? error.message : String(error)}).`);
      }
    } else {
      return say(USAGE);
    }

    // Something stronger than what was just written can still say otherwise.
    const session = await sessionChoice($, feature);
    const written = LAYERS.findIndex(({ source }) => source === scope);
    const stronger = written === -1 ? LAYERS : LAYERS.slice(0, written);
    const winner = (await layersOf($, env)).find(({ source }) => stronger.some((layer) => layer.source === source));
    if (session !== undefined && session !== value) {
      notices.push(`In this session it stays ${session}, as chosen with /gyu-ysk.`);
    } else if (winner !== undefined && winner.value !== value) {
      notices.push(`In this project it stays ${String(winner.value)}: ${winner.label} sets ${env}, which wins.`);
    } else if (winner === undefined && scope === 'global') {
      // A variable given when Claude Code was started is in no settings file.
      const here = await readEnv($, feature);
      if ((here === 'on' || here === 'off') && here !== value)
        notices.push(`In this session it stays ${here}: it was started with ${env}=${here}.`);
    }
    // The compact tool is added when the plugin loads. A changed plugin option reloads it, a changed settings file does not.
    if (feature === 'compact' && value === 'on' && scope !== 'global') notices.push('Sessions that are already open need /reload-plugins.');
    if (feature === 'ysk' && value === 'on') {
      const source = await youShouldKnow($);
      if (source?.isEnabled === false)
        notices.push(`There are no notes to hand over yet. You should know, the built-in plugin that writes them: ${source.text}`);
    }
    const where = scope === 'global' ? 'every project' : `this project (${SCOPES[scope]})`;

    return say([`${feature} is now ${value} for ${where}.`, ...notices].join('\n'));
  }).catch(($, e, next) => ({ text: `/${COMMAND} failed: ${next.error.message ?? next.error.kind}`, isTextDisplayOnly: true }));
};
