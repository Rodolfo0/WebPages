import styles from './publication.module.css';

/** Minimal public page until Issue 22 renders the blocks of the snapshot. */
export default function SitePlaceholder({ title }: { title: string }) {
  return (
    <main className={styles.page}>
      <h1 className={styles.title}>{title}</h1>
    </main>
  );
}
