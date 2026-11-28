# 공부 교시표

학교·운동·학원 시간을 빼고 남는 시간에 짠 공부 교시표야. 빌드 과정 없이 정적 파일(HTML/CSS/JS)로만 되어 있어.

## 기능
- **일주일 / 하루 보기**: 폰에서는 하루 보기가 기본이고, 버튼 하나로 일주일 표로 바꿀 수 있어
- **지금 / 다음 교시**: 남은 시간과 진행 막대를 보여줘. 새벽 0~3시는 전날 칸으로 계산해
- **편집** (✏️ 편집 → 칸 누르기)
  - *이번 주만*: 그 날짜에만 적용돼 (점선 칸으로 표시)
  - *매주 계속*: 기본 시간표 자체를 바꿔
  - 직접 입력으로 다른 과목도 넣을 수 있어. 설정에서 처음 시간표로 되돌릴 수 있어
- **교시 방식** (⚙️ 설정)
  - 기본: 50분 공부 + 10분 휴식
  - 뽀모도로: 25분 + 5분 + 25분 + 5분
- **알람**: 공부 시작 / 휴식 시작 / 미리 알림(1~10분 전), 소리 + 진동 + 알림
- 바꾼 내용은 기기 안(localStorage)에 저장돼

## 알람 주의
웹으로 열면 **앱 화면이 켜져 있을 때만** 확실하게 울려. 화면이 꺼지면 브라우저가 타이머를 멈추거든.
APK로 만들 때 아래처럼 Capacitor + Local Notifications를 쓰면, 앱이 다음 48시간 알람을 기기에 미리 예약해서 화면이 꺼져도 울려 (`app.js`의 `scheduleNative`).

## APK 만들기 (Capacitor)
Node.js랑 Android Studio가 필요해.

```bash
npm init -y
npm i @capacitor/core @capacitor/cli @capacitor/android @capacitor/local-notifications
npx cap init "공부 교시표" com.whale7777.timetable --web-dir www
mkdir www && cp index.html style.css app.js sw.js manifest.webmanifest www/ && cp -r icons www/
npx cap add android
npx cap sync android
npx cap open android      # Android Studio에서 Build > Build APK(s)
```

파일을 고친 다음에는 `www/`에 다시 복사하고 `npx cap sync android`를 실행하면 돼.

PWA 그대로 APK로 만들고 싶으면 [PWABuilder](https://www.pwabuilder.com)에 Pages 주소를 넣어도 돼. 다만 이 방법은 화면이 꺼졌을 때 알람이 안 울려.
