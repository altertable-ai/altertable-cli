import type {
  CompletionContext,
  CompletionFlag,
  CompletionSpec,
} from '@/commands/completion/lib/spec.ts';
import { aliasFlagToken } from '@/lib/command-descriptor.ts';

export function formatBashCompletion(spec: CompletionSpec): string {
  const rootFlagWords = flagWords(spec.root.flags);
  const { valueFlags, ignoredFlags, subcommandEdges } = wordPatterns(spec);

  return `# altertable bash completion
# Preferred install: altertable completion install bash
# Manual install: altertable completion generate bash > ~/.local/share/bash-completion/completions/altertable

_altertable_complete_flag_value() {
  local previousWord="\${COMP_WORDS[COMP_CWORD - 1]}"
  local spec flagNames values flagName valuePrefix completion
  local -a flagNamesArray completions

  for spec in "$@"; do
    flagNames="\${spec%%=*}"
    values="\${spec#*=}"
    IFS="|" read -ra flagNamesArray <<< "\${flagNames}"
    for flagName in "\${flagNamesArray[@]}"; do
      if [[ "\${previousWord}" == "\${flagName}" ]]; then
        COMPREPLY=( $(compgen -W "\${values//,/ }" -- "\${currentWord}") )
        return 0
      fi
      if [[ "\${currentWord}" == "\${flagName}="* ]]; then
        valuePrefix="\${currentWord#"\${flagName}="}"
        completions=( $(compgen -W "\${values//,/ }" -- "\${valuePrefix}") )
        COMPREPLY=()
        for completion in "\${completions[@]}"; do
          COMPREPLY+=("\${flagName}=\${completion}")
        done
        return 0
      fi
    done
  done
  return 1
}

_altertable_is_subcommand() {
  case "$1|$2" in
    ${subcommandEdges.join('|')}) return 0 ;;
  esac
  return 1
}

_altertable_record_operand() {
  if [[ -z "\${ALTERTABLE_COMMAND_PATH}" ]]; then
    ALTERTABLE_COMMAND_PATH="$1"
  elif [[ \${ALTERTABLE_POSITIONAL_COUNT} -eq 0 ]] && _altertable_is_subcommand "\${ALTERTABLE_COMMAND_PATH}" "$1"; then
    ALTERTABLE_COMMAND_PATH+="/$1"
  else
    ((ALTERTABLE_POSITIONAL_COUNT += 1))
  fi
}

_altertable_normalize_words() {
  ALTERTABLE_COMMAND_PATH=""
  ALTERTABLE_POSITIONAL_COUNT=0
  ALTERTABLE_EXPECTS_FLAG_VALUE=0
  local afterSeparator=0
  local index word

  for ((index = 1; index < COMP_CWORD; index++)); do
    word="\${COMP_WORDS[index]}"
    if ((afterSeparator)); then
      _altertable_record_operand "\${word}"
      continue
    fi
    case "\${word}" in
      --)
        afterSeparator=1
        ;;
      ${valueFlags.join('|')})
        if ((index + 1 >= COMP_CWORD)); then
          ALTERTABLE_EXPECTS_FLAG_VALUE=1
          break
        fi
        ((index += 1))
        ;;
      ${ignoredFlags.join('|')})
        ;;
      *)
        _altertable_record_operand "\${word}"
        ;;
    esac
  done
}

_altertable_completions() {
  local currentWord="\${COMP_WORDS[COMP_CWORD]}" completion
  _altertable_normalize_words

  if [[ -z "\${ALTERTABLE_COMMAND_PATH}" ]]; then
${completeFlagValue(spec.root.flags)}    if [[ \${ALTERTABLE_EXPECTS_FLAG_VALUE} -eq 1 ]]; then return; fi
    COMPREPLY=( $(compgen -W "${wordList(spec.root.subcommands, rootFlagWords)}" -- "\${currentWord}") )
    return
  fi

  case "\${ALTERTABLE_COMMAND_PATH}" in
${spec.commands.map(command => formatBashContext(command, spec.root)).join('\n')}
  esac
}

complete -F _altertable_completions altertable
`;
}

function formatBashContext(
  context: CompletionContext,
  root: CompletionContext
): string {
  const flags = availableFlags(context, root);
  const words = flagWords(flags);
  const positionals = context.positionals
    .map(({ completion, values }, index) => {
      if (completion === 'finite') {
        return `      if [[ \${ALTERTABLE_POSITIONAL_COUNT} -eq ${index} ]]; then
        COMPREPLY=( $(compgen -W "${wordList(values, words)}" -- "\${currentWord}") )
        return
      fi
`;
      }
      if (completion === 'file') {
        return `      if [[ \${ALTERTABLE_POSITIONAL_COUNT} -eq ${index} ]]; then
        COMPREPLY=()
        while IFS= read -r completion; do
          COMPREPLY+=("\${completion}")
        done < <(compgen -f -- "\${currentWord}")
        while IFS= read -r completion; do
          COMPREPLY+=("\${completion}")
        done < <(compgen -W "${wordList(words)}" -- "\${currentWord}")
        return
      fi
`;
      }
      return '';
    })
    .join('');

  return `    '${formatPath(context.segments)}')
${completeFlagValue(flags)}      if [[ \${ALTERTABLE_EXPECTS_FLAG_VALUE} -eq 1 ]]; then return; fi
${positionals}      if [[ \${ALTERTABLE_POSITIONAL_COUNT} -eq 0 ]]; then
        COMPREPLY=( $(compgen -W "${wordList(context.subcommands, words)}" -- "\${currentWord}") )
      else
        COMPREPLY=( $(compgen -W "${wordList(words)}" -- "\${currentWord}") )
      fi
      return
      ;;`;
}

export function formatZshCompletion(spec: CompletionSpec): string {
  const rootFlagWords = flagWords(spec.root.flags);
  const { valueFlags, ignoredFlags, subcommandEdges } = wordPatterns(spec);

  return `#compdef altertable
# altertable zsh completion
# Preferred install: altertable completion install zsh
# Manual install: altertable completion generate zsh > ~/.local/share/zsh/site-functions/_altertable

_altertable_add_words() {
  local candidate
  local -a matches
  for candidate in "$@"; do
    if [[ -z "\${PREFIX}" || "\${candidate}" == "\${PREFIX}"* ]]; then
      matches+=("\${candidate}")
    fi
  done
  (( \${#matches[@]} > 0 )) && compadd -- "\${matches[@]}"
}

_altertable_complete_flag_value() {
  local previousWord="\${words[CURRENT - 1]}"
  local spec flagNames values flagName valuePrefix candidate
  local -a matches
  for spec in "$@"; do
    flagNames="\${spec%%=*}"
    values="\${spec#*=}"
    for flagName in \${(s:|:)flagNames}; do
      if [[ "\${previousWord}" == "\${flagName}" ]]; then
        _altertable_add_words \${(s:,:)values}
        return 0
      fi
      if [[ "\${PREFIX}" == "\${flagName}="* ]]; then
        valuePrefix="\${PREFIX#"\${flagName}="}"
        matches=()
        for candidate in \${(s:,:)values}; do
          [[ "\${candidate}" == "\${valuePrefix}"* ]] && matches+=("\${candidate}")
        done
        (( \${#matches[@]} > 0 )) && compadd -P "\${flagName}=" -- "\${matches[@]}"
        return 0
      fi
    done
  done
  return 1
}

_altertable_is_subcommand() {
  case "$1|$2" in
    ${subcommandEdges.join('|')}) return 0 ;;
  esac
  return 1
}

_altertable_record_operand() {
  if [[ -z "\${ALTERTABLE_COMMAND_PATH}" ]]; then
    ALTERTABLE_COMMAND_PATH="$1"
  elif (( ALTERTABLE_POSITIONAL_COUNT == 0 )) && _altertable_is_subcommand "\${ALTERTABLE_COMMAND_PATH}" "$1"; then
    ALTERTABLE_COMMAND_PATH+="/$1"
  else
    (( ALTERTABLE_POSITIONAL_COUNT += 1 ))
  fi
}

_altertable_normalize_words() {
  ALTERTABLE_COMMAND_PATH=""
  ALTERTABLE_POSITIONAL_COUNT=0
  ALTERTABLE_EXPECTS_FLAG_VALUE=0
  integer afterSeparator=0
  integer index=2
  local word

  while (( index < CURRENT )); do
    word="\${words[index]}"
    if (( afterSeparator )); then
      _altertable_record_operand "\${word}"
      (( index += 1 ))
      continue
    fi
    case "\${word}" in
      --)
        afterSeparator=1
        ;;
      ${valueFlags.join('|')})
        if (( index + 1 >= CURRENT )); then
          ALTERTABLE_EXPECTS_FLAG_VALUE=1
          break
        fi
        (( index += 1 ))
        ;;
      ${ignoredFlags.join('|')})
        ;;
      *)
        _altertable_record_operand "\${word}"
        ;;
    esac
    (( index += 1 ))
  done
}

_altertable() {
  _altertable_normalize_words

  if [[ -z "\${ALTERTABLE_COMMAND_PATH}" ]]; then
${completeFlagValue(spec.root.flags)}    if (( ALTERTABLE_EXPECTS_FLAG_VALUE )); then return; fi
    _altertable_add_words ${wordList(spec.root.subcommands, rootFlagWords)}
    return
  fi

  case "\${ALTERTABLE_COMMAND_PATH}" in
${spec.commands.map(command => formatZshContext(command, spec.root)).join('\n')}
  esac
}

if (( $+functions[compdef] )); then
  compdef _altertable altertable
fi
`;
}

function formatZshContext(
  context: CompletionContext,
  root: CompletionContext
): string {
  const flags = availableFlags(context, root);
  const words = flagWords(flags);
  const positionals = context.positionals
    .map(({ completion, values }, index) => {
      if (completion === 'finite') {
        return `      if (( ALTERTABLE_POSITIONAL_COUNT == ${index} )); then
        _altertable_add_words ${wordList(values, words)}
        return
      fi
`;
      }
      if (completion === 'file') {
        return `      if (( ALTERTABLE_POSITIONAL_COUNT == ${index} )); then
        _altertable_add_words ${wordList(words)}
        _files
        return
      fi
`;
      }
      return '';
    })
    .join('');

  return `    '${formatPath(context.segments)}')
${completeFlagValue(flags)}      if (( ALTERTABLE_EXPECTS_FLAG_VALUE )); then return; fi
${positionals}      if (( ALTERTABLE_POSITIONAL_COUNT == 0 )); then
        _altertable_add_words ${wordList(context.subcommands, words)}
      else
        _altertable_add_words ${wordList(words)}
      fi
      return
      ;;`;
}

export function formatFishCompletion(spec: CompletionSpec): string {
  const { valueFlags, ignoredFlags, subcommandEdges } = wordPatterns(spec);
  const rootCondition = fishCondition([], 0);
  const lines = [
    ...spec.root.flags.map(flag =>
      formatFishFlag(
        flag,
        flag.scope === 'root-only' ? rootCondition : undefined
      )
    ),
    `complete -c altertable -f${rootCondition} -a "${wordList(spec.root.subcommands)}"`,
    ...spec.commands.flatMap(formatFishContext),
  ];

  return `# altertable fish completion
# Preferred install: altertable completion install fish
# Manual install: altertable completion generate fish > ~/.config/fish/completions/altertable.fish

function __altertable_is_subcommand
  switch "$argv[1]|$argv[2]"
    case ${subcommandEdges.join(' ')}
      return 0
  end
  return 1
end

function __altertable_using_context
  set -l expected_path $argv[1]
  set -l expected_positionals $argv[2]
  set -l tokens (commandline -opc)
  if test (count $tokens) -gt 0
    set -e tokens[1]
  end

  set -l path
  set -l positional_count 0
  set -l after_separator 0
  set -l index 1
  while test $index -le (count $tokens)
    set -l word $tokens[$index]
    if test $after_separator -eq 1
      set positional_count (math $positional_count + 1)
      set index (math $index + 1)
      continue
    end
    switch $word
      case --
        set after_separator 1
      case ${valueFlags.join(' ')}
        set index (math $index + 1)
      case ${ignoredFlags.map(fishPattern).join(' ')}
      case '*'
        if test -z "$path"
          set path $word
        else if test $positional_count -eq 0; and __altertable_is_subcommand "$path" "$word"
          set path "$path/$word"
        else
          set positional_count (math $positional_count + 1)
        end
    end
    set index (math $index + 1)
  end

  test "$path" = "$expected_path"; or return 1
  if test "$expected_positionals" != any
    test $positional_count -eq $expected_positionals; or return 1
  end
  return 0
end

${lines.join('\n')}
`;
}

function formatFishContext(context: CompletionContext): string[] {
  const { segments, subcommands, positionals, flags } = context;
  return [
    ...(subcommands.length > 0
      ? [
          `complete -c altertable -f${fishCondition(segments, 0)} -a "${wordList(subcommands)}"`,
        ]
      : []),
    ...positionals.flatMap(({ completion, values }, index) => {
      const condition = fishCondition(segments, index);
      if (completion === 'finite')
        return [
          `complete -c altertable -f${condition} -a "${wordList(values)}"`,
        ];
      if (completion === 'file')
        return [`complete -c altertable -F${condition}`];
      return [];
    }),
    ...flags.map(flag => formatFishFlag(flag, fishCondition(segments, 'any'))),
  ];
}

function fishCondition(
  segments: readonly string[],
  positionalCount: number | 'any'
): string {
  return ` -n "__altertable_using_context '${formatPath(segments)}' '${positionalCount}'"`;
}

function formatFishFlag(flag: CompletionFlag, condition = ''): string {
  // fish takes short flags via -s and every long form via its own -l.
  const alias = flag.alias
    ? `${flag.alias.length === 1 ? ' -s ' : ' -l '}${flag.alias}`
    : '';
  const description = flag.description
    ? ` -d '${flag.description.replace(/['\\]/g, '\\$&')}'`
    : '';
  const values =
    flag.values.length > 0 ? ` -f -r -a "${wordList(flag.values)}"` : '';
  return `complete -c altertable${alias} -l ${flag.name}${description}${values}${condition}`;
}

/** fish expands `--flag=*` unless the wildcard is quoted. */
function fishPattern(pattern: string): string {
  return pattern.endsWith('=*') ? `'${pattern}'` : pattern;
}

/** Case patterns the shells use to tell flags, flag values, and subcommands apart. */
function wordPatterns({ root, commands }: CompletionSpec) {
  const flags = [root, ...commands].flatMap(context => context.flags);
  const valueFlags = new Set(
    flags.filter(flag => flag.takesValue).flatMap(flagForms)
  );
  const booleanFlags = new Set(
    flags
      .filter(flag => !flag.takesValue)
      .flatMap(flagForms)
      .filter(flag => !valueFlags.has(flag))
  );
  return {
    valueFlags: [...valueFlags],
    ignoredFlags: [
      ...[...valueFlags].map(flag => `${flag}=*`),
      ...booleanFlags,
    ],
    subcommandEdges: commands.flatMap(({ segments, subcommands }) =>
      subcommands.map(name => `'${formatPath(segments)}|${name}'`)
    ),
  };
}

function availableFlags(
  context: CompletionContext,
  root: CompletionContext
): CompletionFlag[] {
  const flags = [
    ...context.flags,
    ...root.flags.filter(flag => flag.scope !== 'root-only'),
  ];
  return [...new Map(flags.map(flag => [flag.name, flag])).values()];
}

function flagWords(flags: readonly CompletionFlag[]): string[] {
  return flags.flatMap(flagForms);
}

function flagForms(flag: CompletionFlag): string[] {
  return flag.alias
    ? [aliasFlagToken(flag.alias), `--${flag.name}`]
    : [`--${flag.name}`];
}

/** The bash or zsh line that completes the values of flags with a fixed set. */
function completeFlagValue(flags: readonly CompletionFlag[]): string {
  const specs = flags
    .filter(flag => flag.values.length > 0)
    .map(flag => `"${flagForms(flag).join('|')}=${flag.values.join(',')}"`);
  return specs.length > 0
    ? `      if _altertable_complete_flag_value ${specs.join(' ')}; then return; fi\n`
    : '';
}

function formatPath(segments: readonly string[]): string {
  return segments.join('/');
}

function wordList(...words: Array<readonly string[]>): string {
  return words.flat().join(' ');
}
