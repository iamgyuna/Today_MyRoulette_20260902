# 오늘 뭐 하지?

오늘 할 일을 여섯 가지 선택지 중에서 정해주는 정적 웹 룰렛입니다.

## 로컬 실행

별도 빌드 과정이나 패키지 설치가 필요하지 않습니다. 프로젝트 루트의 `index.html`을 브라우저에서 열면 실행됩니다.

로컬 HTTP 서버를 사용하는 경우 프로젝트 폴더에서 원하는 정적 서버를 실행한 뒤 `/index.html`에 접속하면 됩니다.

## 배포

프로젝트 폴더 전체를 압축하거나 그대로 정적 호스팅 서비스에 업로드할 수 있습니다. 서버 코드, 데이터베이스, 환경변수가 필요하지 않습니다.

## 주요 파일

- `index.html`: 앱 화면과 접근성 마크업
- `app.js`: 룰렛 회전, 셔플, 초기화, 결과 영상 표시, 사운드 및 축하 효과
- `design/reference/components.css`: 공통 디자인 구성요소
- `design/reference/static-ui.css`: 앱 화면과 반응형·애니메이션 스타일
- `design/icon_images`: 룰렛 아이콘 원본
- `design/result_images`: 결과 삽화 원본
- `design/result_movies`: 결과 영상 원본(JPG 포스터와 오류 대체 화면을 함께 사용)
- `meeting/`: AI 기획 회의실 (`index.html`, `meeting.css`, `meeting.js`)
- `meeting-3d/`: 3D 회의실. claude.ai에 올려서 쓰는 버전 (`index.html`, `room.js`, `app.js`, `three.min.js`)

## 3D 회의실 (`meeting-3d/`)

API 키 없이 쓰는 회의실입니다. claude.ai에 올린 페이지로 열어야 회의가 됩니다. 파일만 열면 방은 보이지만 AI를 부를 수 없습니다.

- **회의**: 안건을 적고 `회의 시작`을 누르면 GPT, Gemini, Claude 자리의 캐릭터가 차례로 말합니다. 의장은 언제든 끼어들어 묻습니다. 끝나면 결론, 할 일, 걱정거리를 담은 회의록이 나옵니다.
- **누가 말하나**: Claude는 직접 말합니다. GPT와 Gemini 자리는 처음에 Claude가 대신 말하고, 화면에 그렇게 표시합니다. `진짜 모델`에서 Vercel AI Gateway로 연결하면 두 모델이 직접 말하며, 쓴 만큼 Vercel 크레딧에서 빠집니다.
- **파일**: `room.js`는 3D 방과 캐릭터, `app.js`는 회의 진행, `three.min.js`는 three.js r160(MIT)입니다.

## AI 기획 회의실 (`meeting/`)

`meeting/index.html`을 열면 Gemini · GPT · Claude가 참석하는 기획 회의실이 열립니다. 사용자는 의장입니다.

- **진행 방식**: 안건을 적고 회의를 시작하면 참석자가 순서대로 발언합니다. 1라운드 아이디어 발산 → 중간 라운드 검토·토론 → 마지막 라운드 수렴·결론 순서이고, 끝나면 서기가 회의록(결정 사항, 액션 아이템 표, 리스크, 다음 안건)을 씁니다.
- **의장 개입**: 언제든 전체에게 발언하거나, 특정 참석자를 지목해 질문할 수 있습니다. 자동 진행·일시정지·발언 끊기·다음 발언을 지원합니다.
- **참석자 설정**: 역할·역할 설명·모델·발언 순서·참석 여부를 바꿀 수 있습니다. 기본 역할은 GPT=아이디어 메이커, Gemini=리서처·현실 검토, Claude=진행자·구조화입니다.
- **API 키**: 화면 오른쪽 위 `API 키 설정`에서 OpenAI, Google AI Studio, Anthropic 키를 넣습니다. 키는 서버 없이 브라우저에서 각 회사 API로 직접 전송되며, 원할 때만 localStorage에 저장됩니다. `연결 확인`을 누르면 그 키로 쓸 수 있는 모델 목록을 불러오고, 기본 모델이 목록에 없으면 자동으로 맞춥니다.
- **내보내기**: 회의록 복사, 회의 전체를 `.md` 파일로 저장. 진행 중인 회의는 새로고침해도 이어집니다.

사용한 API: OpenAI Responses API, Gemini `streamGenerateContent`(SSE), Anthropic Messages API(스트리밍).

