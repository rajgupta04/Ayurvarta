import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { LayoutDashboard, LogOut } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { signOutUser } from '../firebase/auth';
import { LotusEmblem } from './LiquidGlassTitle';
import styles from './Header.module.css';

const Header = () => {
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const { currentUser, userDocument } = useAuth();
  const { pathname } = useLocation();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll);
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const handleLogout = async () => {
    try {
      await signOutUser();
    } catch (error) {
      console.error('Error signing out:', error);
    }
  };

  const isActive = (target) => pathname === target || (target !== '/' && pathname.startsWith(target));

  return (
    <header className={`${styles.header} ${scrolled ? styles.scrolled : ''}`}>
      <div className={styles.leftGroup}>
        <Link to="/" className={styles.brandLink} aria-label="AyurVarta Home">
          <span className={styles.logoWrap}>
            <LotusEmblem size={28} className={styles.lotusGlow} />
          </span>
          <span className={styles.brand}>AyurVarta</span>
        </Link>
      </div>

      <nav className={`${styles.nav} ${menuOpen ? styles.open : ''}`} aria-label="Primary navigation">
        <Link to="/" className={`${styles.navLink} ${pathname === '/' ? styles.navLinkActive : ''}`}>Home</Link>
        <Link to="/about" className={`${styles.navLink} ${isActive('/about') ? styles.navLinkActive : ''}`}>About</Link>
        <Link to="/quiz" className={`${styles.navLink} ${isActive('/quiz') || isActive('/assessment') ? styles.navLinkActive : ''}`}>Assessments</Link>
        <Link to="/diet-plan" className={`${styles.navLink} ${isActive('/diet-plan') ? styles.navLinkActive : ''}`}>Diet Plan</Link>
        <Link to="/services" className={`${styles.navLink} ${isActive('/services') ? styles.navLinkActive : ''}`}>Explore</Link>
        <Link to="/faq" className={`${styles.navLink} ${isActive('/faq') ? styles.navLinkActive : ''}`}>FAQ</Link>
      </nav>

      <div className={styles.rightGroup}>
        {pathname.startsWith('/dashboard') ? (
          <Link to="/" className={styles.dashBtn}>Home</Link>
        ) : (
          <Link to="/dashboard" className={styles.dashBtn}>
            <LayoutDashboard size={15} />
            <span>Dashboard</span>
          </Link>
        )}

        {currentUser ? (
          <div className={styles.userMenu}>
            <span className={styles.userInfo}>
              {userDocument?.displayName || currentUser.email}
              {userDocument?.role && (
                <span className={styles.userRole}>({userDocument.role})</span>
              )}
            </span>
            <button onClick={handleLogout} className={styles.logoutBtn} title="Sign out">
              <LogOut size={14} />
              <span>Logout</span>
            </button>
          </div>
        ) : (
          <Link to="/auth" className={styles.loginBtn}>Sign In</Link>
        )}

        <button
          className={`${styles.hamburger} ${menuOpen ? styles.active : ''}`}
          onClick={() => setMenuOpen((v) => !v)}
          aria-label="Toggle menu"
          aria-expanded={menuOpen}
        >
          <span />
          <span />
          <span />
        </button>
      </div>
    </header>
  );
};

export default Header;
