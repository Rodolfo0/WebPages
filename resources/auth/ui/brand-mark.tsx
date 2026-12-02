import styles from './auth.module.css';

export default function BrandMark() {
  return (
    <span className={styles.brand}>
      <svg className={styles.brandLogo} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M22 19.27A2.73 2.73 0 0 1 19.27 22h-4.54A2.73 2.73 0 0 1 12 19.27V12h7.27A2.73 2.73 0 0 1 22 14.73z" fill="var(--folder-lilac)" />
        <path d="M20 2a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="var(--folder-lime)" />
        <path d="M7 15a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z" fill="var(--folder-tangerine)" />
        <path d="M12 12H4.73A2.73 2.73 0 0 1 2 9.27V4.73A2.73 2.73 0 0 1 4.73 2h4.54A2.73 2.73 0 0 1 12 4.73z" fill="var(--accent)" />
      </svg>
      Site Creator
    </span>
  );
}
