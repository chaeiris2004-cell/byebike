# 바이바이크 운영 대시보드

## 실행

1. `.env`에 `bike_api`와 ngrok 인증키 `ngrok_key=<ngrok 인증 토큰>`을 설정합니다. 현재 서버는 서울 열린데이터광장 URL 형식과 인증키 단독 형식을 모두 지원합니다.
2. PowerShell에서 `python .\server.py`를 실행합니다.
3. `https://unmurmurously-nontrading-sherice.ngrok-free.dev`를 엽니다. 서버 실행 시 ngrok CLI 터널도 함께 시작되고, `Ctrl+C`로 서버와 터널을 종료합니다.

ngrok CLI가 설치되어 있어야 합니다. 카카오 디벨로퍼스의 JavaScript SDK 허용 도메인에 `https://unmurmurously-nontrading-sherice.ngrok-free.dev`를 등록해야 합니다. 카카오 JavaScript 키는 브라우저에서 보이는 키이며, 서울 API 인증값과 ngrok 인증키는 서버에서만 사용합니다.

## 설정

`dashboard-config.js`에서 API 경로, 새로고침 주기, 페이지 크기, 재고율 위험 기준과 지도 설정을 조정합니다. 재고율 20% 이하를 부족, 130% 이상을 과잉으로 판정합니다. 목표 재고율은 아직 정해지지 않았으므로 부족·과잉 대수는 산출하지 않습니다.

서버의 `HIST_PUBLISH_DELAY_MIN` 환경 변수는 대여소 이력 스냅샷을 사용할 게시 지연(분)을 지정하며, 기본값은 3분입니다. 직전 1시간 순증감은 팝업에서 표시하지 않습니다.

## 데이터 / 예측

임시 표시 데이터와 생성 산출물은 `temp-data/` 폴더에 둡니다. 모의 시나리오를 다시 만들려면 `python make_mock_scenario.py`, 폴링 로그를 남기려면 `python poll_test.py`를 실행합니다.

화면은 `{ baseTime, stations[] }` 데이터 계약을 사용합니다. 현재 재고는 서울시 실시간 API 값이며, `stock.h1`과 `stock.h3`가 아직 전달되지 않아 기본 데모에서는 결정적 시뮬레이션 값을 사용합니다. 상단의 `데모 예측` 표시가 켜진 동안 예측값은 실제 모델 결과가 아닙니다.

`모델 시연`은 별도 모델 JSON을 사용하는 과거 재생 모드이며, `실시간` 서울 API 데이터와 섞이지 않습니다. JSON은 `adaptModelLive`에서 대시보드 데이터 계약으로 변환합니다. 원본 모델 전달 폴더에서 데이터를 준비하려면 `python prepare_model_data.py`를 실행합니다. 기본 입력 경로는 저장소 상위의 `타팀원\모델\연동용`이며, 준비 결과는 커밋 대상에서 제외되는 `temp-data/model/`에 생성됩니다. `python validate_model_data.py`로 준비된 JSON과 시나리오를 검사할 수 있습니다.