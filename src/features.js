// 계정 기능(로그인·동기화·정보 제보)은 개발이 끝날 때까지 기본으로 끈다. 빌드할 때 값이 고정된다.
export const accountsEnabled = process.env.NEXT_PUBLIC_ENABLE_ACCOUNTS === 'true';
