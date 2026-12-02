import Link from 'next/link';
import styles from './publication.module.css';

/** The same page for a site that does not exist, is not published or is archived. */
export default function SiteNotFound() {
  return (
    <main className={styles.page}>
      <h1 className={styles.title}>Página no disponible</h1>
      <p className={styles.copy}>Revisa que la dirección esté bien escrita. Puede que este sitio no exista o que no esté publicado.</p>
      <Link className={styles.link} href="/">Ir al inicio</Link>
    </main>
  );
}
