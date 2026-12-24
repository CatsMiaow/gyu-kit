# gyu-kit

긴 세션에서 매번 손으로 하던 일을 대신해 주는 Claude Code 플러그인입니다. [English](README.md)

| 기능 | 지금 사용자가 직접 하는 일 | 켜면 자동으로 되는 일 |
| --- | --- | --- |
| [`ysk`](#ysk-you-should-know-카드를-claude에게-자동으로-넘기기) | You should know 카드를 지켜보다가 Claude에게 보내기 | Claude가 일하는 도중에 카드 내용을 바로 넘기기 |
| [`ledger`](#ledger-압축해도-버린-방법을-기억하기) | 압축된 뒤에 이미 버린 방법을 다시 설명하기 | 버린 방법과 출처를 다음 압축으로 그대로 넘기기 |
| [`compact`](#compact-작업-사이의-압축을-claude에게-맡기기) | 컨텍스트 사용량을 확인하고 `/compact` 입력하기 | 다른 일을 시작하기 전에 스스로 압축하기 |
| [`bash`](#bash-위험한-rm을-claude가-고치게-하기) | bypass 모드에서도 뜨는 `rm` 확인 창에 답하기 | Claude가 명령을 고쳐 쓰고 이어서 진행하기 |

네 기능 모두 직접 켜기 전에는 꺼져 있습니다.

## 설치

Claude Code 세션에서 실행합니다.

```text
/plugin install gyu-kit --marketplace CatsMiaow/gyu-kit
```

셸에서는 이렇게 설치합니다.

```bash
claude plugin install gyu-kit --marketplace CatsMiaow/gyu-kit
```

macOS의 Claude Code 2.1.357에서 만들었습니다. mod(훅 모듈)를 지원하는 버전이 필요해요.

## 기능 켜기

기능 이름, `on`이나 `off`, 적용할 범위를 차례로 적습니다.

```text
/gyu-kit ledger on global
```

| 범위 | 적용되는 곳 | 저장되는 파일 |
| --- | --- | --- |
| `global` | 내 모든 프로젝트 | `~/.claude/settings.json` |
| `project` | 이 프로젝트에서 gyu-kit을 쓰는 모든 사람 | `.claude/settings.json` |
| `local` | 이 프로젝트에서 나만 | `.claude/settings.local.json` |

`local`이 `project`보다, `project`가 `global`보다 우선합니다. 그래서 모든 프로젝트에서 켜 두고 한 프로젝트에서만 끌 수 있어요.

`/gyu-kit`만 입력하면 무엇이 켜져 있고 어느 설정이 그렇게 정했는지 보여 줍니다.

```text
ysk     on   hand You should know notes to the agent (.claude/settings.json)
ledger  on   keep dead ends and references through compactions (global)
compact off  let the agent compact between two tasks (default)
bash    off  send fixable rm confirmations back to the agent (default)
```

## `ysk`: You should know 카드를 Claude에게 자동으로 넘기기

You should know는 Claude Code에 들어 있는 플러그인입니다. 세션을 지켜보다가 놓치기 쉬운 것을 찾으면 "Heads up" 같은 카드를 띄워요.

❌ **켜기 전**

- 카드에서 **Learn more**와 **Chat in main session**을 차례로 고르고 메시지를 보내야 Claude가 볼 수 있습니다.
- 카드를 늦게 보면 Claude가 이미 잘못된 방향으로 작업을 끝낸 뒤일 수 있습니다. 그러면 리뷰하고 다시 고치느라 시간과 토큰이 또 듭니다.

✅ **켠 뒤**

- Claude가 일하는 도중에 gyu-kit이 카드 내용을 넘기고 카드를 닫습니다.
- 어떤 카드를 넘겼는지 화면에 한 줄로 나옵니다. Claude에게는 다음 답의 첫머리에서 그 카드를 언급해 달라고 합니다.
- 턴이 끝날 때 온 카드는 Claude가 한 번 더 답하게 만듭니다.

👍 **좋은 점**

- 카드가 뜨는지 지켜보거나 직접 전달하지 않아도 됩니다.
- 작업을 끝내기 전에 Claude가 다시 생각해 보고 방향을 바꿀 수 있습니다.
- 다 만든 뒤에 다시 하는 일이 줄어듭니다.

아래는 `ysk`를 켜고, 시연용으로 직접 쓴 카드를 넣어 본 예시 세션입니다. 작업 도중에 카드가 오자, Claude가 빠뜨린 상한을 끝내기 전에 바로 더했어요.

![터미널 화면: gyu-kit이 "The wait has no upper limit" 카드를 Claude에게 넘기고, Claude가 방금 쓴 코드의 대기 시간을 30초로 제한함](assets/ysk.png)

**둘 다 켜기**

You should know는 기본으로 꺼져 있으니 `ysk`와 함께 켜 주세요.

```text
/plugin enable cc-plugin-you-should-know@builtin
/gyu-kit ysk on global
```

첫 명령은 `/plugin` 메뉴를 엽니다. Esc로 메뉴를 닫아야 적용돼요. 설치되지 않은 플러그인이라고 나오면 그 세션에서는 쓸 수 없는 것입니다. 필요한 조건은 [Claude Code 문서](https://code.claude.com/docs/en/interactive-mode#you-should-know-suggestions)에 있어요.

**알아 둘 점**

- `/gyu-ysk`는 둘 다 켜져 있는지 보여 줍니다. `/gyu-ysk off`는 이 세션에서만 카드를 넘기지 않게 해요.
- You should know는 답하지 않은 카드가 쌓이면 카드를 덜 띄웁니다. gyu-kit이 그 횟수를 0으로 되돌려서 카드가 계속 떠요. 카드마다 토큰이 조금씩 듭니다.
- `PATH`에 `node`가 있어야 합니다.
- You should know의 저장 파일(`~/.claude/plugins/store/`)을 이용합니다. Claude Code를 업데이트한 뒤 카드가 넘어가지 않으면 이슈로 알려 주세요.

## `ledger`: 압축해도 버린 방법을 기억하기

❌ **켜기 전**

- 대화가 너무 길어지면 Claude Code는 대화를 요약으로 바꿉니다. 다음 압축에서는 그 요약을 다시 요약합니다.
- 그러다 어떤 방법을 왜 버렸는지가 사라져서, Claude가 같은 방법을 또 권하기도 합니다.

✅ **켠 뒤**

- 압축할 때마다 버린 방법, 그리고 출처가 있는 결론을 따로 적습니다. 다음 압축부터는 이 줄을 그대로 옮깁니다.
- 최근 항목은 대화에 남습니다. 오래된 항목은 주제별로 나눠 파일로 옮기고, Claude에게는 짧은 목차를 남깁니다.
- 메시지나 도구 호출에 오래된 항목과 같은 옵션, 경로, 식별자가 나오면 그 항목을 Claude에게 다시 보여 줍니다.
- 턴 도중에 시작되려는 자동 압축은 턴이 끝날 때까지 미룹니다. 남은 공간이 10만 토큰을 넘을 때 동작합니다.

👍 **좋은 점**

- 무엇을 왜 버렸는지 다시 설명하지 않아도 됩니다.
- 여러 번 압축해도 어떤 결론이 어디서 나왔는지 Claude가 알고 있습니다.
- 세션이 길어져도 기록이 크게 불어나지 않습니다.

기록은 이런 모습이에요. 표식은 늘 영어이고, 내용은 대화하는 언어로 적습니다.

```text
- [dead end] `setInterval`로 충전: 타이머가 프로세스를 붙잡아 종료가 멈춤
- [reference] 파트너 키의 버스트: 200, `/export`에만 (source: 티켓 EDGE-4417)
```

**알아 둘 점**

- 프로젝트의 `.claude/gyu-kit/`에 파일을 만듭니다. 대화 내용이 들어 있어서, 폴더 안의 `.gitignore`가 git에 올라가지 않게 막아요. 세션을 다시 이어 갈 수 있는 동안은 폴더를 지우지 마세요.
- 압축이 더 오래 걸리고 모델을 더 부릅니다. 오래된 항목을 나눌 때 Opus 모델을 한 번, 그 항목을 찾아 읽을 때 몇 번 더 불러요.
- 기록은 대화마다 따로입니다. `/clear`를 하거나 새 세션을 열면 빈 상태로 시작합니다.
- Claude에게 알려 주기만 하고 막지는 않습니다. 절대 일어나면 안 되는 일은 권한 규칙이나 훅으로 막으세요.

## `compact`: 작업 사이의 압축을 Claude에게 맡기기

❌ **켜기 전**

- Claude Code는 요청할 때마다 대화 전체를 보냅니다. 오래전에 끝난 작업의 대화도 함께 갑니다.
- 작업이 끝날 때마다 컨텍스트 사용량을 직접 확인하고 `/compact`를 입력해야 합니다.
- 자동 압축은 크기만 보고 시작해서 작업 도중에 끼어들기도 합니다.

✅ **켠 뒤**

- 요청을 보내면 gyu-kit이 먼저 대화 크기를 봅니다. 정한 크기보다 작으면 아무것도 하지 않아요.
- 정한 크기를 넘었을 때만 Claude가 두 가지를 판단합니다. 앞의 작업이 커밋과 문서까지 마무리됐는지, 새 요청이 앞의 작업과 상관없는 일인지입니다.
- 둘 다 맞으면 스스로 압축한 뒤 새 요청을 이어서 합니다.
- 앞의 작업을 더 묻거나 고치는 요청이면 압축하지 않고 이어 갑니다. 대화가 계속 커지면 Claude Code의 자동 압축이 맡습니다.
- `ledger`도 켜져 있으면 그 기록도 함께 넘어갑니다.

👍 **좋은 점**

- 컨텍스트 사용량을 지켜보거나 `/compact`를 입력하지 않아도 됩니다.
- 작업 도중이 아니라 앞의 작업이 끝난 뒤에 압축합니다.
- 다음 작업을 작은 대화로 시작하니 단계마다 쓰는 토큰이 줄어듭니다.

**크기 정하기**

대화가 30만 토큰을 넘어야 동작합니다. 작은 대화는 압축해도 얻는 것이 적기 때문이에요. 컨텍스트 창이 20만 토큰이면 이 크기에 닿지 않으니 더 작게 정해 주세요.

```text
/gyu-compact 120k
```

이 값은 내 모든 프로젝트에 적용됩니다. 가장 작은 값은 `10k`이고, `0`은 크기를 따지지 않는다는 뜻이에요.

**알아 둘 점**

- 작업이 끝나자마자 압축하지는 않습니다. 바로 이어지는 질문에 앞의 내용이 필요할 수 있기 때문이에요.
- 압축을 멈추려면 Esc를 누릅니다. 그 뒤에 "continue"라고 보내면 압축하지 않고 새 일을 합니다.
- 대화형 세션에서만 동작합니다. `claude -p`와 서브에이전트에서는 쓸 수 없어요.
- 크기를 재는 데는 토큰이 들지 않습니다. 정한 크기를 넘으면 직접 입력한 메시지에 판단해 달라는 한 줄을 붙여요. 첨부가 있거나 Remote Control로 보낸 메시지에는 붙지 않습니다.
- 자동 압축을 이보다 작은 크기로 정해 두었다면(`/autocompact`) 늘 그쪽이 먼저 압축해서 이 기능은 동작하지 않습니다.

## `bash`: 위험한 `rm`을 Claude가 고치게 하기

❌ **켜기 전**

- Claude Code는 bypass 모드에서도 `rm -rf $DIR/*` 같은 명령을 실행하기 전에 묻습니다. 변수가 비어 있으면 엉뚱한 파일이 지워지기 때문이에요.
- Claude가 명령을 다르게 쓰기만 하면 되는 경우에도, 답할 때까지 작업이 멈춥니다.

✅ **켠 뒤**

- 이 확인을 Claude에게 돌려보내면서 이유와 더 안전하게 쓰는 방법을 알려 줍니다.
- 지울 파일을 먼저 살펴보고, 이번 작업에서 만들었거나 지워 달라고 한 파일만 지우게 합니다. 사람이 고친 파일이나 누가 만들었는지 모르는 파일은 남기고 알리게 해요.
- Claude가 명령을 고쳐 쓰고 이어서 진행합니다.
- 나머지 확인은 그대로 나에게 옵니다. gyu-kit이 명령을 대신 승인하는 일은 없습니다.

👍 **좋은 점**

- 자리를 비운 동안에도 작업이 이어집니다.
- 명령을 고쳐 써도 풀리지 않는 확인만 나에게 옵니다.

> [!WARNING]
> 무엇을 지울지는 Claude의 판단에 맡깁니다. 위의 내용은 Claude에게 주는 지시이고, **gyu-kit이 지울 수 있는 범위를 강제로 막지는 않습니다**. bypass 모드에서는 고쳐 쓴 명령이 Claude Code의 검사를 통과하면 묻지 않고 실행돼요. 이 검사는 변수가 비었는지만 보고 어떤 폴더가 들었는지는 보지 않아서 `DIR=$HOME; rm -rf "${DIR:?}"/*`도 통과합니다. 백업이 없다면 이 기능을 켜지 마세요. 범위를 확실히 제한하려면 Claude Code를 [컨테이너나 가상 머신](https://code.claude.com/docs/en/sandbox-environments)에서 실행하세요.

| Claude Code가 묻는 명령 | `bash`를 켜면 |
| --- | --- |
| 고쳐 쓰는 방법이 정해진 `rm`과 `rmdir`: 비어 있을 수 있는 변수, 명령 치환, `cd` 뒤의 상대 경로 | 🤖 Claude에게 돌아감 |
| 해석하지 못한 명령 중 `rm`, `delete`, `unlink` 같은 단어가 없는 것 | 🤖 Claude에게 돌아감 |
| 해석하지 못한 명령 중 그런 단어가 있는 것 | 🙋 나에게 물음 |
| 홈 폴더, `/usr` 같은 중요한 폴더 | 🙋 나에게 물음 |
| 그 밖의 모든 것 | 🙋 나에게 물음 |

확인 창은 영어 문구로 알아봅니다. 업데이트로 문구가 바뀌면 예전처럼 나에게 물어요.

## 설정 자세히 보기

| 명령 | 하는 일 |
| --- | --- |
| `/gyu-kit` | 기능을 보여 주거나 켜고 끔 |
| `/gyu-ysk` | `ysk`의 상태를 보여 주거나 이 세션에서만 바꿈 |
| `/gyu-compact` | `compact`가 동작할 대화 크기를 보여 주거나 바꿈 |

`global` 설정은 `/config` 메뉴에서도 바꿀 수 있습니다.

`project`와 `local`로 켜면 `/gyu-kit`이 설정 파일의 `env`에 변수를 적습니다. 직접 적어도 되고, 값은 `on`과 `off`만 인정해요.

```json
{ "env": { "GYU_KIT_YSK": "on", "GYU_KIT_LEDGER": "on", "GYU_KIT_COMPACT": "off", "GYU_KIT_BASH": "off" } }
```

- 같은 변수를 `~/.claude/settings.json`에 적으면 모든 프로젝트에 적용되고, `/gyu-kit ... global`보다 우선합니다.
- 신뢰하기로 한 저장소가 이 방법으로 `bash` 같은 기능을 켤 수도 있습니다. 어느 파일이 켰는지는 `/gyu-kit`이 보여 주고, `/gyu-kit bash off local`로 끌 수 있어요.
- 열려 있는 세션에는 저절로 반영됩니다. 다만 프로젝트에서 `compact`를 켰다면 `/reload-plugins`를 실행해야 하고, `/gyu-ysk`로 바꾼 세션은 그 값을 계속 써요.

## 개인정보

gyu-kit은 자체 서비스로 아무것도 보내지 않습니다. `ledger`가 모델을 한 번 더 부르는 것도 다른 요청처럼 사용 중인 Claude Code 세션을 거칩니다.

## 제거

```bash
claude plugin uninstall gyu-kit@catsmiaow
claude plugin marketplace remove catsmiaow
```

설정 파일에 적힌 `GYU_KIT_*` 변수와 `.claude/gyu-kit/` 폴더는 남으니 직접 지워 주세요.

## 라이선스

[MIT](LICENSE)
