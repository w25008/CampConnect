import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Heart, MessageCircle, Send, Trash2, UserPlus, UserCheck, Home, Users, Mail, LogOut, RefreshCw, Search, Sparkles, Bell, Sun, Moon, User, Pencil, GraduationCap, BookOpen, Cake, MapPin, Calendar, Camera, ImagePlus, X, MoreHorizontal, Info, Plus, Flag, ChevronLeft, ChevronRight, Share2, Link, ArrowLeft, Check, CheckCheck, Shield, UsersRound, Bookmark, FolderInput, Folder, KeyRound, Reply, Forward, Smile, Ban } from 'lucide-react';
import { supabase, openedFromRecoveryLink, openedFromExpiredLink } from './lib/supabase.js';
import { loadChatIdentity, registerChatIdentity, recoverChatIdentity, resetChatIdentity, loadEncryptedConversation, sendEncryptedMessage, editEncryptedMessage, deleteEncryptedMessage, getRecipientChatKey, recoverChatIdentityWithPassword, passwordBackupStatus, refreshPasswordBackupAfterRestore, createPasswordBackupFromCode, rewrapPasswordBackup, revealRecoveryCode, ensureChatIdentity, PasswordBackupError, MessageActionsSetupError } from './lib/chatApi.js';
import { clearLocalChatIdentity, hasUnsavedRecoveryCode } from './lib/e2ee.js';
import { buildAudienceEditPayload } from './lib/postAudience.js';
import { orderVisibleSavedPosts } from './lib/savedPosts.js';
import { checkContactKey, acceptContactKey, verifyContactKey } from './lib/contactKeys.js';
import loginLogo from './login-logo.png';
import gaigoLogo from './gaigo-logo.png';
import itcollegeLogo from './itcollege-logo.png';
import { AVATAR_BUCKET, POST_IMAGE_BUCKET, isImageFile, publicUrl, shrinkImage, uploadImage, removeImages, postImagePaths } from './images.js';
import { translate, initialLang, saveLang, LANGUAGES, localeFor } from './i18n.js';
import { translateText } from './lib/translate.js';
import { initialTheme, saveTheme } from './theme.js';
import { handleFromEmail } from './username.js';
import { SCHOOL_DOMAINS, isSchoolEmail } from './schoolEmail.js';
import { unlockAudio, playSound } from './sounds.js';
import { pushState, enablePush, disablePush, refreshPush, needsHomeScreen } from './lib/push.js';
import { mergeCommentLikeState, toggleCommentLikeState } from './lib/commentLikes.js';
import { REACTION_EMOJIS, reactionKey, groupReactions, applyReactionToggle, loadReactions, saveReactionToggle, isReactionsSetupError } from './lib/reactions.js';
import { makeNavSnapshot, navSnapshotKey, parseNavSnapshot } from './lib/navHistory.js';

const MAX_POST = 500;
const MAX_COMMENT = 300;
const MAX_MESSAGE = 1000;
const MAX_IMAGES = 4; // per post (enforced in supabase/migrations/0006_post_editing.sql)
const COMMENT_STICKERS = [
  { id: 'heart', emoji: '❤️' }, { id: 'laugh', emoji: '😂' }, { id: 'party', emoji: '🎉' },
  { id: 'love', emoji: '🥰' }, { id: 'thumbs-up', emoji: '👍' }, { id: 'clap', emoji: '👏' },
  { id: 'flower', emoji: '🌸' }, { id: 'sparkles', emoji: '✨' }, { id: 'cat', emoji: '🐱' },
  { id: 'rainbow', emoji: '🌈' },
];
const EMAIL_EXAMPLE = SCHOOL_DOMAINS.map(domain => `w25009@${domain}`).join(' / ');
const stamp = (value, lang) => new Date(value).toLocaleString(localeFor(lang), { dateStyle: 'medium', timeStyle: 'short' });
const snip = (text, max = 70) => (text.length > max ? `${text.slice(0, max).trimEnd()}...` : text);
const display = profile => profile?.display_name || profile?.handle || 'Member';
// People's names must never be machine-translated (e.g. by the browser's own translate button).
const Name = ({ profile }) => <bdi className="notranslate" translate="no">{display(profile)}</bdi>;
function Avatar({ profile, large }) {
  const [failed, setFailed] = useState('');
  const className = `avatar ${large ? 'avatar-lg' : ''}`;
  const path = profile?.avatar_path;
  // Show the profile photo if there is one; fall back to the first letter if it can't load.
  if (path && failed !== path) return <img className={className} src={publicUrl(AVATAR_BUCKET, path)} alt="" loading="lazy" onError={() => setFailed(path)}/>;
  return <span className={className} aria-hidden="true"><User/></span>;
}
// Birthdays are stored as YYYY-MM-DD; show only month and day, and avoid timezone shifts.
const birthdayText = (value, lang) => {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(localeFor(lang), { month: 'long', day: 'numeric', timeZone: 'UTC' });
};
const mergeRows = (prev, rows, key) => [...new Map([...prev, ...rows].map(r => [r[key], r])).values()];
async function searchAudienceProfiles(term, userId) {
  const [handles, names] = await Promise.all([
    supabase.from('profiles').select('id,handle,display_name,avatar_path').ilike('handle', `%${term}%`).limit(15),
    supabase.from('profiles').select('id,handle,display_name,avatar_path').ilike('display_name', `%${term}%`).limit(15),
  ]);
  if (handles.error || names.error) throw (handles.error || names.error);
  return [...new Map([...(handles.data || []), ...(names.data || [])]
    .filter(profile => profile.id !== userId)
    .map(profile => [profile.id, profile])).values()].slice(0, 20);
}
const EMPTY_FORM = { display_name: '', handle: '', school: '', course: '', year: '', gender: '', birthday: '', hometown: '', bio: '' };
// A person's avatar and/or name, clickable to open their profile.
function PersonLink({ onOpen, title, className = '', children }) {
  return <button type="button" className={`person-link ${className}`} onClick={onOpen} title={title}>{children}</button>;
}
function ReportDialog({ t, busy, onCancel, onSubmit }) {
  const [reason, setReason] = useState('spam');
  const [note, setNote] = useState('');
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onCancel(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return <div className="modal-backdrop" onClick={onCancel}>
    <form className="modal panel report-form" role="dialog" aria-modal="true" aria-label={t('reportTitle')} onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); onSubmit(reason, note); }}>
      <h3>{t('reportTitle')}</h3>
      <p className="muted">{t('reportPrivacy')}</p>
      <label>{t('reportReason')}<select value={reason} onChange={e => setReason(e.target.value)}>{['spam', 'harassment', 'inappropriate', 'other'].map(r => <option key={r} value={r}>{t(`reason_${r}`)}</option>)}</select></label>
      <label>{t('reportNote')}<textarea rows={3} maxLength={300} value={note} onChange={e => setNote(e.target.value)}/></label>
      <div className="form-actions-inline"><button type="button" className="secondary" onClick={onCancel}>{t('cancel')}</button><button className="danger-button" disabled={busy}>{t('sendReport')}</button></div>
    </form>
  </div>;
}
function ConfirmDialog({ message, confirmLabel, cancelLabel, onConfirm, onCancel }) {
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onCancel(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return <div className="modal-backdrop" onClick={onCancel}>
    <div className="modal panel" role="alertdialog" aria-modal="true" aria-label={message} onClick={e => e.stopPropagation()}>
      <p>{message}</p>
      <div className="form-actions-inline"><button className="secondary" autoFocus onClick={onCancel}>{cancelLabel}</button><button className="danger-button" onClick={onConfirm}>{confirmLabel}</button></div>
    </div>
  </div>;
}
// User-written text (a post caption or a comment) with a tap-to-translate
// toggle into the current UI language. The original text is the default;
// the translation is fetched on demand and results are cached by the
// translate module, so switching back and forth does not re-fetch.
function TranslatableText({ text, t, lang, className }) {
  const [state, setState] = useState({ mode: 'original', translated: '' });
  // A different UI language (or edited text) invalidates what is shown.
  useEffect(() => { setState({ mode: 'original', translated: '' }); }, [lang, text]);
  async function showTranslation() {
    if (state.translated) { setState(s => ({ ...s, mode: 'translated' })); return; }
    setState(s => ({ ...s, mode: 'loading' }));
    const result = await translateText(text, lang);
    if (result) setState({ mode: 'translated', translated: result });
    else setState(s => ({ ...s, mode: 'failed' }));
  }
  const showing = state.mode === 'translated';
  return <>
    <p className={className}>{showing ? state.translated : text}</p>
    <div className="translate-row">
      {showing
        ? <button type="button" className="translate-toggle" onClick={() => setState(s => ({ ...s, mode: 'original' }))}>{t('seeOriginal')}</button>
        : <button type="button" className="translate-toggle" disabled={state.mode === 'loading'} onClick={showTranslation}>{state.mode === 'loading' ? t('translating') : t('seeTranslation')}</button>}
      {showing && <span className="translate-note">{t('machineTranslation')}</span>}
      {state.mode === 'failed' && <span className="translate-note">{t('translationFailed')}</span>}
    </div>
  </>;
}
function Lightbox({ t, urls, index, onIndex, onClose, post, canReport, likeCount, commentCount, liked, saved, busy, onLike, onComment, onSave, onShare, onCopyLink, onReport }) {
  const many = urls.length > 1;
  const go = step => onIndex((index + step + urls.length) % urls.length);
  useEffect(() => {
    const onKey = e => {
      if (e.key === 'Escape') onClose();
      if (many && e.key === 'ArrowRight') onIndex((index + 1) % urls.length);
      if (many && e.key === 'ArrowLeft') onIndex((index - 1 + urls.length) % urls.length);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [index, many, urls.length, onIndex, onClose]);
  return <div className="lightbox" role="dialog" aria-modal="true" aria-label={t('postImageAlt')} onClick={onClose}>
    <img src={urls[index]} alt={t('postImageAlt')} onClick={e => e.stopPropagation()}/>
    <button className="lightbox-btn close" onClick={onClose} aria-label={t('close')} title={t('close')}><X size={22}/></button>
    {many && <>
      <button className="lightbox-btn prev" onClick={e => { e.stopPropagation(); go(-1); }} aria-label={t('previousImage')} title={t('previousImage')}><ChevronLeft size={26}/></button>
      <button className="lightbox-btn next" onClick={e => { e.stopPropagation(); go(1); }} aria-label={t('nextImage')} title={t('nextImage')}><ChevronRight size={26}/></button>
      <span className="lightbox-count">{index + 1} / {urls.length}</span>
    </>}
    {post && <div className="lightbox-post-actions" role="toolbar" aria-label={t('postActions')} onClick={e => e.stopPropagation()}>
      <button type="button" className={liked ? 'active' : ''} disabled={busy} aria-label={liked ? t('unlikePost') : t('likePost')} onClick={onLike}><Heart size={19} fill={liked ? 'currentColor' : 'none'}/><span>{likeCount}</span></button>
      <button type="button" aria-label={t('comments')} onClick={onComment}><MessageCircle size={19}/><span>{commentCount}</span></button>
      <button type="button" className={saved ? 'active' : ''} disabled={busy} aria-label={saved ? t('unsavePost') : t('savePost')} onClick={onSave}><Bookmark size={19} fill={saved ? 'currentColor' : 'none'}/></button>
      <button type="button" onClick={onShare}><Share2 size={19}/><span>{t('share')}</span></button>
      <button type="button" onClick={onCopyLink}><Link size={18}/><span>{t('copyLink')}</span></button>
      {canReport && <button type="button" aria-label={t('reportPost')} onClick={onReport}><Flag size={18}/><span>{t('reportPost')}</span></button>}
    </div>}
  </div>;
}
function ThemeToggle({ t, theme, onToggle }) {
  const label = theme === 'dark' ? t('lightMode') : t('darkMode');
  return <button type="button" className="icon-button theme-toggle" onClick={onToggle} aria-label={label} title={label}>{theme === 'dark' ? <Sun size={17}/> : <Moon size={17}/>}</button>;
}
function LangToggle({ t, lang, onChange }) {
  return <span className="lang-switch notranslate" translate="no">
    <select aria-label={t('language')} lang={lang} value={lang} onChange={e => onChange(e.target.value)}>
      {LANGUAGES.map(([code, label]) => <option key={code} value={code} lang={code}>{label}</option>)}
    </select>
  </span>;
}

function AuthTop({ t, lang, onChangeLang, theme, onToggleTheme }) {
  return <div className="auth-top"><div className="auth-logos"><img className="auth-side-logo" src={gaigoLogo} alt="Gaigo"/><img className="auth-logo" src={loginLogo} alt="CampConnect"/><img className="auth-side-logo" src={itcollegeLogo} alt="IT College"/></div><div className="prefs"><LangToggle t={t} lang={lang} onChange={onChangeLang}/><ThemeToggle t={t} theme={theme} onToggle={onToggleTheme}/></div></div>;
}
function Auth({ notify, t, lang, onChangeLang, theme, onToggleTheme, onSignInPassword }) {
  const [signup, setSignup] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The username is the school email ID; the database sets it, this is just the preview.
  const h = handleFromEmail(email);
  async function sendReset(e) {
    e.preventDefault(); setError(''); notify('');
    if (!isSchoolEmail(email)) { setError(t('errSchoolEmail', { example: EMAIL_EXAMPLE })); return; }
    setBusy(true);
    // The link in the email returns here; App then shows the new-password screen.
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}${window.location.pathname}` });
    setBusy(false);
    if (err) { setError(err.message || t('errContinue')); return; }
    // Same message whether or not the address has an account, so this can't be used to probe emails.
    notify(t('resetEmailSent')); setForgot(false);
  }
  async function submit(e) {
    e.preventDefault(); setError(''); notify('');
    if (!isSchoolEmail(email)) { setError(t('errSchoolEmail', { example: EMAIL_EXAMPLE })); return; }
    if (signup && !name.trim()) { setError(t('errSignupFields')); return; }
    setBusy(true);
    try {

      const result = signup
        ? await supabase.auth.signUp({ email: email.trim(), password, options: { data: { display_name: name.trim(), handle: h } } })
        : await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) throw result.error;
      // With email confirmation on, Supabase returns a fake success (a user with no identities) for an email that's already registered.
      if (signup && result.data.user?.identities?.length === 0) {
        setError(t('errEmailExists')); setSignup(false); return;
      }
      if (signup && !result.data.session) { notify(t('signupDone')); setSignup(false); }
      // Hand the just-entered password to App's transient in-memory ref so
      // the chat key can be restored / backed up with it this session. It is
      // never stored, logged, or sent anywhere except Supabase Auth above.
      if (result.data.session) onSignInPassword?.(password);
    } catch (err) {
      if (signup && /already registered/i.test(err.message || '')) { setError(t('errEmailExists')); setSignup(false); }
      else setError(err.message || t('errContinue'));
    }
    finally { setBusy(false); }
  }
  const top = <AuthTop t={t} lang={lang} onChangeLang={onChangeLang} theme={theme} onToggleTheme={onToggleTheme}/>;
  if (forgot) return <div className="auth-wrap"><div className="auth-card">
    {top}
    <h1 lang={lang}>{t('forgotTitle')}</h1>
    <p className="muted">{t('forgotSubtitle')}</p>
    <form className="stack-form" onSubmit={sendReset}>
      <label>{t('schoolEmail')}<input required type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder={`w25000@${SCHOOL_DOMAINS[0]}`} /></label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? t('pleaseWait') : t('sendResetLink')}</button>
    </form>
    <button className="text-button" onClick={() => { setForgot(false); setError(''); }}>{t('backToSignIn')}</button>
  </div></div>;
  return <div className="auth-wrap"><div className="auth-card">
    {top}
    <h1 lang={lang}>{signup ? t('createAccountTitle') : t('tagline')}</h1>
    {signup && <p className="muted">{t('signupSubtitle')}</p>}
    <form className="stack-form" onSubmit={submit}>
      {signup && <label>{t('displayName')}<input required maxLength={60} autoComplete="name" value={name} onChange={e => setName(e.target.value)} /></label>}
      <label>{t('schoolEmail')}<input required type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder={`w25000@${SCHOOL_DOMAINS[0]}`} /></label>
      {signup && <p className="username-preview">{isSchoolEmail(email) ? t('usernamePreview', { handle: h }) : t('usernameHint')}</p>}
      <label>{t('password')}<input required type="password" minLength={6} autoComplete={signup ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} /></label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? t('pleaseWait') : signup ? t('createAccount') : t('signIn')}</button>
    </form>
    {!signup && <button className="text-button" onClick={() => { setForgot(true); setError(''); }}>{t('forgotPassword')}</button>}
    <button className="text-button" onClick={() => { setSignup(!signup); setError(''); }}>{signup ? t('haveAccount') : t('newHere')}</button>
  </div></div>;
}
// Shown after opening the link from a password-reset email: the user is signed in only to choose a new password.
function NewPassword({ t, lang, onChangeLang, theme, onToggleTheme, onDone }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault(); setError('');
    if (password !== confirm) { setError(t('errPasswordMismatch')); return; }
    setBusy(true);
    const { error: err } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (err) { setError(err.message || t('errContinue')); return; }
    onDone(password);
  }
  return <div className="auth-wrap"><div className="auth-card">
    <AuthTop t={t} lang={lang} onChangeLang={onChangeLang} theme={theme} onToggleTheme={onToggleTheme}/>
    <h1 lang={lang}>{t('newPasswordTitle')}</h1>
    <form className="stack-form" onSubmit={submit}>
      <label>{t('newPassword')}<input required type="password" minLength={6} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
      <label>{t('confirmPassword')}<input required type="password" minLength={6} autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} /></label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? t('pleaseWait') : t('savePassword')}</button>
    </form>
  </div></div>;
}

export default function App() {
  const [session, setSession] = useState(null);
  const [checking, setChecking] = useState(true);
  const [recovering, setRecovering] = useState(openedFromRecoveryLink); // came from a password-reset email
  const [tab, setTab] = useState('feed');
  const [profiles, setProfiles] = useState([]);
  const [posts, setPosts] = useState([]);
  const [savedPostIds, setSavedPostIds] = useState([]);
  const [savedPostCollections, setSavedPostCollections] = useState({});
  const [savedCollections, setSavedCollections] = useState([]);
  const [savedCollectionFilter, setSavedCollectionFilter] = useState('all');
  const [newSavedCollection, setNewSavedCollection] = useState('');
  const [savePicker, setSavePicker] = useState(null); // { post, newName } while choosing where to save
  const [savedIdsLoading, setSavedIdsLoading] = useState(true);
  const [savedRevision, setSavedRevision] = useState(0);
  const [savedPosts, setSavedPosts] = useState([]);
  const [savedLoading, setSavedLoading] = useState(false);
  const savedPostsRequest = useRef(0);
  const [groups, setGroups] = useState([]);
  const [groupPreviews, setGroupPreviews] = useState({});
  const [groupHistory, setGroupHistory] = useState({ id: '', posts: [], authors: [], hasMore: false, loading: false });
  const [communityRevision, setCommunityRevision] = useState(0);
  const groupHistoryRequest = useRef(0);
  const historyScroll = useRef(null);
  const [groupMembers, setGroupMembers] = useState([]);
  const [activeGroup, setActiveGroup] = useState('');
  const [groupEditName, setGroupEditName] = useState(null);
  const [boardText, setBoardText] = useState('');
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [groupView, setGroupView] = useState('list'); // phones show the list or one thread
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const threadRef = useRef(null);
  const [groupName, setGroupName] = useState('');
  const [memberQuery, setMemberQuery] = useState('');
  const [memberMatches, setMemberMatches] = useState([]);
  const [likes, setLikes] = useState([]);
  const [counts, setCounts] = useState([]);
  const [commentsByPost, setCommentsByPost] = useState({});
  const [loadingComments, setLoadingComments] = useState({});
  const [searchResults, setSearchResults] = useState([]);
  const [selectedProfile, setSelectedProfile] = useState(null);
  const [searching, setSearching] = useState(false);
  const [follows, setFollows] = useState([]);
  const [messages, setMessages] = useState([]);
  const [recipient, setRecipient] = useState('');
  // Floating message bubble (chat head) shown over every page except Messages.
  const [bubbleOpen, setBubbleOpen] = useState(false);
  const [bubbleChat, setBubbleChat] = useState(''); // person id open in the bubble, '' = contact list
  const [bubblePos, setBubblePos] = useState(null); // { x, y } once dragged; null = bottom-right
  const bubbleDrag = useRef(null);
  const bubbleMessagesRef = useRef(null);
  const [query, setQuery] = useState('');
  const [postText, setPostText] = useState('');
  const [postAudience, setPostAudience] = useState('school');
  const [postGroup, setPostGroup] = useState('');
  const [chosenStudents, setChosenStudents] = useState([]);
  const [audienceQuery, setAudienceQuery] = useState('');
  const [audienceMatches, setAudienceMatches] = useState([]);
  const [editAudienceQuery, setEditAudienceQuery] = useState('');
  const [editAudienceMatches, setEditAudienceMatches] = useState([]);
  const [postImages, setPostImages] = useState([]); // [{ file, preview }] picked in the composer
  const postImageInput = useRef(null);
  const editImageInput = useRef(null);
  const [menuPost, setMenuPost] = useState(''); // post whose ⋯ menu is open
  const [editingPost, setEditingPost] = useState(null); // { id, audience, groupId, recipients, body, keep, added, original }
  const [reportTarget, setReportTarget] = useState(null); // { type, id }
  const [confirmBox, setConfirmBox] = useState(null); // { message, confirmLabel, onConfirm }
  const [lightbox, setLightbox] = useState(null); // { paths, index }
  const [focusPost, setFocusPost] = useState({ id: '', post: null, loading: false }); // single-post page
  const [shareTarget, setShareTarget] = useState(null); // post being sent to someone in a message
  const [shareQuery, setShareQuery] = useState('');
  const [shareToFeedTarget, setShareToFeedTarget] = useState(null); // post being shared to own profile/feed
  const [shareCaption, setShareCaption] = useState('');
  const [likersTarget, setLikersTarget] = useState(null); // { post, people, loading }
  // Comment heart likes (migration 0029). commentLikesReady flips false
  // when the table is missing, hiding hearts until the admin applies it.
  const [commentLikeState, setCommentLikeState] = useState({ counts: {}, mine: [] });
  const [commentLikesReady, setCommentLikesReady] = useState(true);
  // Our own confirm dialog: the browser's confirm() is blocked in some browsers.
  const askConfirm = (message, confirmLabel, onConfirm) => setConfirmBox({ message, confirmLabel, onConfirm });
  useEffect(() => {
    if (!menuPost) return undefined;
    const close = () => setMenuPost('');
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuPost]);
  // Facebook Messenger-style message actions: holding a bubble (touch) opens
  // its action menu; on desktop the toolbar beside the bubble appears on hover.
  const longPressTimer = useRef(null);
  const cancelLongPress = () => { if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null; } };
  // Emoji reactions (migration 0028). reactionsReady flips false when the
  // table is missing, hiding the whole feature until the admin applies it.
  const [messageReactions, setMessageReactions] = useState({}); // 'dm:id'|'grp:id' -> rows
  const [reactionsReady, setReactionsReady] = useState(true);
  const [reactPicker, setReactPicker] = useState(''); // message key whose emoji picker is open
  useEffect(() => {
    if (!reactPicker) return undefined;
    const close = () => setReactPicker('');
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [reactPicker]);
  const startLongPress = (key) => { cancelLongPress(); longPressTimer.current = setTimeout(() => { setMenuPost(key); if (reactionsReady) setReactPicker(key); }, 450); };
  const refreshReactions = async (kind, ids) => {
    try {
      const { byKey, setupMissing } = await loadReactions(supabase, kind, ids);
      if (setupMissing) { setReactionsReady(false); return; }
      setMessageReactions(prev => {
        const next = { ...prev };
        for (const id of ids) next[reactionKey(kind, id)] = byKey.get(reactionKey(kind, id)) || [];
        return next;
      });
    } catch { /* reactions are decorative; never block the thread on them */ }
  };
  const toggleReaction = async (kind, messageId, emoji) => {
    const key = reactionKey(kind, messageId);
    const before = messageReactions[key] || [];
    setReactPicker('');
    setMessageReactions(prev => ({ ...prev, [key]: applyReactionToggle(before, userId, emoji) }));
    try {
      await saveReactionToggle(supabase, kind, messageId, userId, before, emoji);
    } catch (err) {
      setMessageReactions(prev => ({ ...prev, [key]: before }));
      if (isReactionsSetupError(err)) setReactionsReady(false);
      else setError(err.message || t('errMessage'));
    }
  };
  // The database refuses these too (0031_shared_posts_reaction_blocks_usernames.sql).
  const reactionBlocked = kind => kind === 'dm' && blockedIds.includes(recipient);
  const renderReactButton = (kind, messageId) => {
    if (!reactionsReady) return null;
    const key = reactionKey(kind, messageId);
    return <span className="msg-menu-wrap">
      <button type="button" className="icon-button" disabled={busy !== '' || reactionBlocked(kind)} aria-label={t('reactToMessage')} title={t('reactToMessage')} aria-haspopup="true" aria-expanded={reactPicker === key} onClick={e => { e.stopPropagation(); setReactPicker(reactPicker === key ? '' : key); }}><Smile size={15}/></button>
      {reactPicker === key && !reactionBlocked(kind) && <span className="reaction-picker panel" role="group" aria-label={t('reactToMessage')} onClick={e => e.stopPropagation()}>
        {REACTION_EMOJIS.map(emoji => <button key={emoji} type="button" aria-label={`${t('reactToMessage')} ${emoji}`} onClick={() => toggleReaction(kind, messageId, emoji)}>{emoji}</button>)}
      </span>}
    </span>;
  };
  const renderReactionChips = (kind, messageId) => {
    if (!reactionsReady) return null;
    const chips = groupReactions(messageReactions[reactionKey(kind, messageId)], userId);
    if (!chips.length) return null;
    return <span className="reaction-chips">{chips.map(chip =>
      <button key={chip.emoji} type="button" className={`reaction-chip ${chip.mine ? 'mine' : ''}`} disabled={reactionBlocked(kind)} aria-label={`${t('reactToMessage')} ${chip.emoji}`} aria-pressed={chip.mine} onClick={() => toggleReaction(kind, messageId, chip.emoji)}>{chip.emoji}<small>{chip.count}</small></button>)}</span>;
  };
  const avatarInput = useRef(null);
  const groupAvatarInput = useRef(null);
  const [messageText, setMessageText] = useState('');
  const messageDrafts = useRef({}); // unsent text per contact, so it can't go to the wrong person
  const [replyToMessage, setReplyToMessage] = useState(null); // decrypted DM quoted by the next send
  const [editingMessage, setEditingMessage] = useState(null); // own DM loaded into the composer for editing
  const [forwardState, setForwardState] = useState(null); // { text, membersOnly } while the forward picker is open
  const [forwardQuery, setForwardQuery] = useState('');
  const [boardReply, setBoardReply] = useState(null); // group board post quoted by the next board post
  const [commentQuote, setCommentQuote] = useState({}); // postId -> comment quoted by the next comment
  const [chatIdentity, setChatIdentity] = useState(null);
  const [chatKeyLoading, setChatKeyLoading] = useState(false);
  const [pushStatus, setPushStatus] = useState('off');
  const [pushError, setPushError] = useState('');
  const [recoveryInput, setRecoveryInput] = useState('');
  // Profile "show recovery code" flow: the code is never displayed at chat
  // setup time any more; it lives inside the password backup (v2 payload)
  // and is revealed here after a password check.
  const [revealOpen, setRevealOpen] = useState(false);
  const [revealPassword, setRevealPassword] = useState('');
  const [revealCodeInput, setRevealCodeInput] = useState('');
  const [revealedCode, setRevealedCode] = useState('');
  const [revealNeedsCode, setRevealNeedsCode] = useState(false);
  const [revealError, setRevealError] = useState('');
  const [codeCopied, setCodeCopied] = useState(false);
  // Password-restore state: pwBackup mirrors passwordBackupStatus() for the
  // current chat key ('unknown' until checked). The sign-in password itself
  // is kept only in signInPasswordRef (transient memory, never state,
  // storage, or logs) so chat restore/backup can use it during this session.
  const [pwBackup, setPwBackup] = useState('unknown');
  const [restorePassword, setRestorePassword] = useState('');
  const [pwRestoreError, setPwRestoreError] = useState('');

  const signInPasswordRef = useRef('');
  const [recipientKey, setRecipientKey] = useState(null);
  const [recipientFingerprint, setRecipientFingerprint] = useState('');
  const [verifiedRecipientFingerprint, setVerifiedRecipientFingerprint] = useState('');
  const [recipientKeyChanged, setRecipientKeyChanged] = useState(false);
  // Which contact recipientFingerprint belongs to. While switching chats the old
  // contact's fingerprint is still in state for a moment and must not be used for the new one.
  const [fingerprintOwner, setFingerprintOwner] = useState('');
  const [blockedIds, setBlockedIds] = useState([]);
  const [commentText, setCommentText] = useState({});
  const [commentMedia, setCommentMedia] = useState({});
  const [editingComment, setEditingComment] = useState(null);
  const [stickerPickerPost, setStickerPickerPost] = useState('');
  const commentImageInputs = useRef({});
  const [openComments, setOpenComments] = useState({});
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Notifications: who follows me, messages sent to me, and what I've already seen (kept per browser).
  const [followers, setFollowers] = useState(null);
  const [incoming, setIncoming] = useState([]);
  const [notifyProfiles, setNotifyProfiles] = useState([]);
  const [seen, setSeen] = useState(null);
  const [newFollowerIds, setNewFollowerIds] = useState([]);
  const [activity, setActivity] = useState({ likes: [], comments: [], posts: [] });
  const [freshNotifs, setFreshNotifs] = useState([]);
  const [lang, setLang] = useState(initialLang);
  const t = (key, vars) => translate(lang, key, vars);
  useEffect(() => {
    if (!openedFromExpiredLink) return;
    setNotice(t('emailLinkExpired'));
    window.history.replaceState(null, '', window.location.pathname);
  }, []);
  const when = value => stamp(value, lang);
  const langRef = useRef(lang);
  langRef.current = lang;
  const changeLang = next => { setLang(next); saveLang(next); };
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const [theme, setTheme] = useState(initialTheme);
  const toggleTheme = () => setTheme(prev => { const next = prev === 'dark' ? 'light' : 'dark'; saveTheme(next); return next; });
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  // Profile page: whose profile is open, its data, and the edit form.
  const [viewProfileId, setViewProfileId] = useState('');
  const [profileView, setProfileView] = useState({ id: '', data: null, posts: [], followers: 0, following: 0, loading: false });
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ current: '', next: '', confirm: '' });
  const [flash, setFlash] = useState('');
  const profileRequest = useRef(0);
  useEffect(() => { if (!flash) return undefined; const timer = setTimeout(() => setFlash(''), 3000); return () => clearTimeout(timer); }, [flash]);
  const userId = session?.user?.id;
  // Push notifications: show this device's state, and keep its saved subscription and language fresh.
  useEffect(() => {
    if (!userId) return;
    let active = true;
    pushState().then(state => { if (!active) return; setPushStatus(state); if (state === 'on') refreshPush(supabase, lang).catch(() => {}); }).catch(() => {});
    return () => { active = false; };
  }, [userId, lang]);
  const messageRequest = useRef(0);
  const communityRequest = useRef(0);
  const communityUser = useRef(userId);
  communityUser.current = userId;
  const recipientRef = useRef('');
  const chatIdentityRef = useRef(null);
  useEffect(() => { chatIdentityRef.current = chatIdentity; }, [chatIdentity]);
  useEffect(() => {
    if (!supabase) { setChecking(false); return; }
    let active = true;
    supabase.auth.getSession().then(({ data, error: err }) => {
      if (active) { if (err) setError(err.message); setSession(data.session); setChecking(false); }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      if (active) { if (event === 'PASSWORD_RECOVERY') setRecovering(true); if (event === 'SIGNED_OUT') signInPasswordRef.current = ''; setSession(next); setChecking(false); }
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);
  // Accounts made before the school-email rule (e.g. Gmail) are signed straight back out.
  const rejectAccount = useCallback(async key => {
    await supabase.auth.signOut();
    setNotice(translate(langRef.current, key));
  }, []);
  useEffect(() => {
    if (session && !isSchoolEmail(session.user?.email || '')) rejectAccount('errNotSchoolAccount');
  }, [session, rejectAccount]);
  const loadCommunity = useCallback(async (spin = false) => {
    if (!userId) return;
    const request = ++communityRequest.current;
    if (spin) setLoading(true);
    try {
      const [postResult, recentProfiles, followResult, groupResult, membershipResult] = await Promise.all([
        supabase.from('posts').select('*').order('created_at', { ascending: false }).limit(100),
        supabase.from('profiles').select('*').order('created_at', { ascending: false }).limit(50),
        supabase.from('follows').select('follower_id,following_id').eq('follower_id', userId),
        supabase.from('student_groups').select('id,name,owner_id,created_at,avatar_path').order('created_at', { ascending: false }),
        supabase.from('student_group_members').select('group_id,user_id,joined_at'),
      ]);
      const firstError = [postResult, recentProfiles, followResult, groupResult, membershipResult].find(r => r.error);
      if (firstError) throw firstError.error;
      const previewResults = await Promise.all((groupResult.data || []).map(group =>
        supabase.from('posts').select('id,group_id,author_id,body,created_at').eq('group_id', group.id).eq('audience', 'group')
          .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1)));
      const previewError = previewResults.find(result => result.error);
      if (previewError) throw previewError.error;
      const previewRows = previewResults.flatMap(result => result.data || []);
      const postRows = postResult.data || [];
      const ids = postRows.map(p => p.id);
      const authorIds = [...new Set([...postRows.map(p => p.author_id), ...previewRows.map(p => p.author_id), ...(membershipResult.data || []).map(m => m.user_id), userId])];
      const [authorResult, countResult, likeResult] = await Promise.all([
        supabase.from('profiles').select('*').in('id', authorIds),
        ids.length ? supabase.from('post_counts').select('post_id,like_count,comment_count').in('post_id', ids) : Promise.resolve({ data: [], error: null }),
        ids.length ? supabase.from('likes').select('post_id,user_id').eq('user_id', userId).in('post_id', ids) : Promise.resolve({ data: [], error: null }),
      ]);
      const secondError = [authorResult, countResult, likeResult].find(r => r.error);
      if (secondError) throw secondError.error;
      if (request !== communityRequest.current || userId !== communityUser.current) return;
      // Every real member has a profile (created at sign-up). Without one, the account wasn't set up properly.
      if (!(authorResult.data || []).some(p => p.id === userId)) { await rejectAccount('errNoProfile'); return; }
      const byId = new Map([...(recentProfiles.data || []), ...(authorResult.data || [])].map(p => [p.id, p]));
      setProfiles([...byId.values()]); setPosts(postRows);
      setGroupPreviews(Object.fromEntries(previewRows.map(post => [post.group_id, post])));
      setCommunityRevision(value => value + 1);
      setGroups(groupResult.data || []); setGroupMembers(membershipResult.data || []);
      // Merge, so older posts on the Saved, Profile and single-post pages keep theirs.
      setCounts(prev => mergeRows(prev, countResult.data || [], 'post_id'));
      setLikes(prev => [...prev.filter(l => !ids.includes(l.post_id)), ...(likeResult.data || [])]);
      setFollows(followResult.data || []); setError('');
    } catch (err) { if (request === communityRequest.current && userId === communityUser.current) setError(err.message || translate(langRef.current, 'errLoadCommunity')); }
    finally { if (spin && request === communityRequest.current && userId === communityUser.current) setLoading(false); }
  }, [userId, rejectAccount]);
  useEffect(() => {
    if (!userId) return undefined;
    const term = audienceQuery.trim().replace(/[%_]/g, '');
    if (!term || postAudience !== 'selected') { setAudienceMatches([]); return undefined; }
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const profilesForAudience = await searchAudienceProfiles(term, userId);
        if (active) setAudienceMatches(profilesForAudience);
      } catch (err) { if (active) setError(err.message || t('errAction')); }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [userId, audienceQuery, postAudience]);
  useEffect(() => {
    if (!userId || editingPost?.audience !== 'selected') { setEditAudienceMatches([]); return undefined; }
    const term = editAudienceQuery.trim().replace(/[%_]/g, '');
    if (!term) { setEditAudienceMatches([]); return undefined; }
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const profilesForAudience = await searchAudienceProfiles(term, userId);
        if (active) setEditAudienceMatches(profilesForAudience);
      } catch (err) { if (active) setError(err.message || t('errAction')); }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [userId, editAudienceQuery, editingPost?.audience]);
  useEffect(() => {
    if (!userId) {
      setSavedPostIds([]);
      setSavedPostCollections({});
      setSavedCollections([]);
      setSavedCollectionFilter('all');
      setSavedIdsLoading(false);
      setSavedPosts([]);
      return undefined;
    }
    let active = true;
    setSavedIdsLoading(true);
    (async () => {
      const [savedResult, collectionResult] = await Promise.all([
        supabase.from('saved_posts').select('post_id,collection_id').eq('user_id', userId).order('created_at', { ascending: false }),
        supabase.from('saved_collections').select('id,name').eq('user_id', userId).order('created_at', { ascending: true }),
      ]);
      if (!active) return;
      const savedError = savedResult.error || collectionResult.error;
      if (savedError) {
        setError(/PGRST205|42P01/.test(`${savedError.code} ${savedError.message}`) ? t('errSavedPostsSetup') : savedError.message);
        setSavedIdsLoading(false);
        return;
      }
      const savedRows = savedResult.data || [];
      const collections = collectionResult.data || [];
      setSavedPostIds(savedRows.map(row => row.post_id));
      setSavedPostCollections(Object.fromEntries(savedRows.map(row => [row.post_id, row.collection_id])));
      setSavedCollections(collections);
      setSavedCollectionFilter(current => current === 'all' || current === 'uncategorized' || collections.some(collection => collection.id === current) ? current : 'all');
      setSavedIdsLoading(false);
    })();
    return () => { active = false; };
  }, [userId, savedRevision]);
  useEffect(() => {
    const request = ++savedPostsRequest.current;
    if (!userId || tab !== 'saved') { setSavedLoading(false); return undefined; }
    if (savedIdsLoading) { setSavedLoading(true); return undefined; }
    if (!savedPostIds.length) { setSavedPosts([]); setSavedLoading(false); return undefined; }
    let active = true;
    setSavedLoading(true);
    (async () => {
      try {
        const { data, error: postsError } = await supabase.from('posts').select('*').in('id', savedPostIds);
        if (postsError) throw postsError;
        const rows = data || [];
        const authorIds = [...new Set(rows.map(post => post.author_id))];
        const postIds = rows.map(post => post.id);
        const [authorResult, countResult, likeResult] = await Promise.all([
          authorIds.length ? supabase.from('profiles').select('*').in('id', authorIds) : Promise.resolve({ data: [], error: null }),
          postIds.length ? supabase.from('post_counts').select('post_id,like_count,comment_count').in('post_id', postIds) : Promise.resolve({ data: [], error: null }),
          postIds.length ? supabase.from('likes').select('post_id,user_id').eq('user_id', userId).in('post_id', postIds) : Promise.resolve({ data: [], error: null }),
        ]);
        const queryError = [authorResult, countResult, likeResult].find(result => result.error);
        if (queryError) throw queryError.error;
        if (!active || request !== savedPostsRequest.current) return;
        setSavedPosts(orderVisibleSavedPosts(savedPostIds, rows));
        setProfiles(prev => mergeRows(prev, authorResult.data || [], 'id'));
        setCounts(prev => mergeRows(prev, countResult.data || [], 'post_id'));
        setLikes(prev => [...prev.filter(l => !postIds.includes(l.post_id)), ...(likeResult.data || [])]);
      } catch (err) {
        if (active && request === savedPostsRequest.current) setError(err.message || t('errLoadCommunity'));
      } finally {
        if (active && request === savedPostsRequest.current) setSavedLoading(false);
      }
    })();
    return () => { active = false; };
    // The revision refreshes likes, counts and edits after a change made on this page.
  }, [userId, tab, savedPostIds, savedIdsLoading, communityRevision]);
  useEffect(() => {
    if (!userId || tab !== 'groups') return undefined;
    const term = memberQuery.trim().replace(/[%_]/g, '');
    if (!term) { setMemberMatches([]); return undefined; }
    let active = true;
    const timer = setTimeout(async () => {
      const [handles, names] = await Promise.all([
        supabase.from('profiles').select('id,handle,display_name,avatar_path').ilike('handle', `%${term}%`).limit(15),
        supabase.from('profiles').select('id,handle,display_name,avatar_path').ilike('display_name', `%${term}%`).limit(15),
      ]);
      if (!active) return;
      if (handles.error || names.error) { setError((handles.error || names.error).message); return; }
      setMemberMatches([...new Map([...(handles.data || []), ...(names.data || [])].filter(p => p.id !== userId).map(p => [p.id, p])).values()].slice(0, 20));
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [userId, tab, memberQuery]);
  const loadComments = useCallback(async postId => {
    setLoadingComments(prev => ({ ...prev, [postId]: true }));
    // quoted_comment_id arrives with migration 0023; until then the column
    // does not exist, so fall back to the pre-0023 column list (comments
    // then simply render without quotes).
    const columns = 'id,post_id,author_id,body,image_path,sticker_id,created_at';
    let { data, error: err } = await supabase.from('comments')
      .select(`${columns},quoted_comment_id`)
      .eq('post_id', postId).order('created_at', { ascending: false }).limit(100);
    if (err && /quoted_comment_id/.test(err.message || '')) {
      ({ data, error: err } = await supabase.from('comments')
        .select(columns)
        .eq('post_id', postId).order('created_at', { ascending: false }).limit(100));
    }
    if (err) { setError(commentErrorText(err)); }
    else {
      const rows = (data || []).reverse();
      setCommentsByPost(prev => ({ ...prev, [postId]: rows }));
      if (rows.length) {
        const { data: likeRows, error: likeError } = await supabase
          .from('comment_likes').select('comment_id,user_id')
          .in('comment_id', rows.map(c => c.id));
        if (likeError) setCommentLikesReady(false);
        else {
          setCommentLikesReady(true);
          setCommentLikeState(prev => mergeCommentLikeState(prev, rows.map(c => c.id), likeRows || [], userId));
        }
      }
      const authorIds = [...new Set(rows.map(c => c.author_id))];
      if (authorIds.length) {
        const { data: authors, error: authorError } = await supabase.from('profiles')
          .select('*').in('id', authorIds);
        if (authorError) setError(authorError.message);
        else setProfiles(prev => [...new Map([...prev, ...(authors || [])].map(p => [p.id, p])).values()]);
      }
    }
    setLoadingComments(prev => ({ ...prev, [postId]: false }));
  }, [userId]);
  const loadMessages = useCallback(async () => {
    if (!userId || !recipient) { setMessages([]); return; }
    if (!chatIdentityRef.current?.privateKey) { setMessages([]); return; }
    const requestId = ++messageRequest.current;
    try {
      const result = await loadEncryptedConversation(supabase, userId, recipient, chatIdentityRef.current);
      if (requestId !== messageRequest.current || recipient !== recipientRef.current) return;
      setMessages(result.messages); setRecipientKey(result.recipientKey);
      refreshReactions('dm', result.messages.map(m => m.id));
      setRecipientFingerprint(result.recipientFingerprint); setFingerprintOwner(recipient); setError('');
      if (document.visibilityState === 'visible' && result.messages.some(m => m.sender_id === recipient && m.read_at === null)) {
        await supabase.rpc('mark_messages_read', { other_user: recipient });
      }
    } catch (err) {
      if (requestId === messageRequest.current) setError(err.message || t('errMessage'));
    }
  }, [userId, recipient]);
  useEffect(() => {
    if (!userId) { setChatIdentity(null); setBlockedIds([]); return undefined; }
    let active = true;
    setChatKeyLoading(true);
    // Signing in is what enables encrypted chat now: ensureChatIdentity
    // silently creates and registers a key for accounts that have none —
    // so classmates can message a student who has never opened Messages —
    // and unlocks a restorable key with the sign-in password when one is
    // transiently available (Messenger-style restore). It never creates a
    // fresh key over a restorable one, so the worst case is the same
    // recovery-code restore screen as before. If the ensure itself fails,
    // fall back to a plain load so the Messages panels keep their manual
    // setup/restore paths; this runs in the background either way and
    // never blocks the app.
    const identityPromise = ensureChatIdentity(supabase, userId, signInPasswordRef.current)
      .catch(() => loadChatIdentity(supabase, userId));
    Promise.all([
      identityPromise,
      supabase.from('user_blocks').select('blocked_id').eq('blocker_id', userId),
    ]).then(([identity, blockResult]) => {
      if (!active) return;
      if (blockResult.error) throw blockResult.error;
      setChatIdentity(identity);
      setBlockedIds((blockResult.data || []).map(b => b.blocked_id));
      if (identity.publicKey && identity.fingerprint) {
        passwordBackupStatus(supabase, userId, identity.fingerprint)
          .then(status => { if (active) setPwBackup(status); })
          .catch(() => { if (active) setPwBackup('unavailable'); });
      } else if (active) setPwBackup('unknown');
    }).catch(err => { if (active) setError(err.message || 'Could not load private chat.'); })
      .finally(() => { if (active) setChatKeyLoading(false); });
    return () => { active = false; };
  }, [userId]);
  const loadProfile = useCallback(async id => {
    if (!userId || !id) return;
    const requestId = ++profileRequest.current;
    const [profileResult, postResult, followerResult, followingResult] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', id).maybeSingle(),
      supabase.from('posts').select('*').eq('author_id', id).order('created_at', { ascending: false }).limit(50),
      supabase.from('follows').select('follower_id', { count: 'exact', head: true }).eq('following_id', id),
      supabase.from('follows').select('following_id', { count: 'exact', head: true }).eq('follower_id', id),
    ]);
    if (requestId !== profileRequest.current) return;
    const failed = [profileResult, postResult, followerResult, followingResult].find(r => r.error);
    if (failed) { setError(failed.error.message); setProfileView(v => ({ ...v, loading: false })); return; }
    const postRows = postResult.data || [];
    const ids = postRows.map(p => p.id);
    // Older posts may not be in the feed, so fetch their like/comment counts and my likes too.
    if (ids.length) {
      const [countResult, likeResult] = await Promise.all([
        supabase.from('post_counts').select('post_id,like_count,comment_count').in('post_id', ids),
        supabase.from('likes').select('post_id,user_id').eq('user_id', userId).in('post_id', ids),
      ]);
      if (requestId !== profileRequest.current) return;
      if (!countResult.error) setCounts(prev => mergeRows(prev, countResult.data || [], 'post_id'));
      if (!likeResult.error) setLikes(prev => [...prev.filter(l => !ids.includes(l.post_id)), ...(likeResult.data || [])]);
    }
    if (profileResult.data) setProfiles(prev => mergeRows(prev, [profileResult.data], 'id'));
    setProfileView({ id, data: profileResult.data, posts: postRows, followers: followerResult.count ?? 0, following: followingResult.count ?? 0, loading: false });
  }, [userId]);
  const loadNotifications = useCallback(async () => {
    if (!userId) return;
    // Notifications only come from people I follow: their new posts, and their likes and
    // comments on my posts. ("Started following you" still comes from anyone, so I can follow back.)
    const followingResult = await supabase.from('follows').select('following_id').eq('follower_id', userId);
    if (followingResult.error) { setError(followingResult.error.message); return; }
    const followingList = (followingResult.data || []).map(f => f.following_id);
    const none = Promise.resolve({ data: [], error: null });
    const [followerResult, inboxResult, likeResult, commentResult, postResult] = await Promise.all([
      supabase.from('follows').select('follower_id').eq('following_id', userId),
      supabase.from('direct_messages').select('sender_id,created_at').eq('recipient_id', userId).order('created_at', { ascending: false }).limit(500),
      // Likes and comments on my posts (the !inner join keeps only rows whose post I wrote).
      followingList.length ? supabase.from('likes').select('post_id,user_id,posts!inner(author_id,body)').eq('posts.author_id', userId).in('user_id', followingList).limit(500) : none,
      followingList.length ? supabase.from('comments').select('id,post_id,author_id,body,created_at,posts!inner(author_id)').eq('posts.author_id', userId).in('author_id', followingList).order('created_at', { ascending: false }).limit(100) : none,
      followingList.length ? supabase.from('posts').select('*').in('author_id', followingList).order('created_at', { ascending: false }).limit(50) : none,
    ]);
    const failed = [followerResult, inboxResult, likeResult, commentResult, postResult].find(r => r.error);
    if (failed) { setError(failed.error.message); return; }
    const followerIds = (followerResult.data || []).map(f => f.follower_id);
    const inbox = inboxResult.data || [];
    const likeRows = likeResult.data || [];
    setFollowers(followerIds); setIncoming(inbox);
    setActivity({ likes: likeRows, comments: commentResult.data || [], posts: postResult.data || [] });
    // Likes and follows have no timestamp in the database, so remember when this browser first saw each one.
    const untimedKeys = [...likeRows.map(l => `like:${l.post_id}:${l.user_id}`), ...followerIds.map(id => `follow:${id}`)];
    setSeen(s => {
      if (!s) return s;
      const known = s.firstSeen;
      if (known && untimedKeys.length === Object.keys(known).length && untimedKeys.every(k => k in known)) return s;
      const now = new Date().toISOString();
      return { ...s, firstSeen: Object.fromEntries(untimedKeys.map(k => [k, k in (known || {}) ? known[k] : (known ? now : null)])) };
    });
    const peopleIds = [...new Set([...followerIds, ...inbox.map(m => m.sender_id), ...likeRows.map(l => l.user_id), ...(commentResult.data || []).map(c => c.author_id), ...(postResult.data || []).map(p => p.author_id)])];
    if (peopleIds.length) {
      const { data, error: err } = await supabase.from('profiles').select('*').in('id', peopleIds);
      if (!err) setNotifyProfiles(data || []);
    }
  }, [userId]);
  useEffect(() => { if (userId) loadCommunity(true); else { setProfiles([]); setPosts([]); setMessages([]); setLikes([]); setCounts([]); } }, [userId, loadCommunity]);
  // Nothing typed or revealed by one account may be left for the next one in this tab.
  useEffect(() => {
    messageDrafts.current = {};
    setMessageText(''); setRecipient(''); setSelectedProfile(null);
    setRevealOpen(false); setRevealPassword(''); setRevealCodeInput(''); setRevealedCode(''); setRevealNeedsCode(false); setCodeCopied(false);
  }, [userId]);
  useEffect(() => {
    setFollowers(null); setIncoming([]); setNotifyProfiles([]); setNewFollowerIds([]); setActivity({ likes: [], comments: [], posts: [] }); setFreshNotifs([]);
    if (!userId) { setSeen(null); return; }
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem(`campconnect_seen_${userId}`)); } catch { stored = null; }
    // First visit on this browser: start counting from now so old activity doesn't flood the badges.
    setSeen(stored?.since ? stored : { since: new Date().toISOString(), followers: null, senders: {} });
    loadNotifications();
  }, [userId, loadNotifications]);
  useEffect(() => {
    if (!userId || !seen) return;
    try { localStorage.setItem(`campconnect_seen_${userId}`, JSON.stringify(seen)); } catch { /* storage unavailable */ }
  }, [userId, seen]);
  useEffect(() => { if (seen && followers && seen.followers === null) setSeen(s => ({ ...s, followers })); }, [seen, followers]);
  useEffect(() => { recipientRef.current = recipient; messageRequest.current += 1; setMessages([]); setRecipientKey(null); setRecipientFingerprint(''); setFingerprintOwner(''); }, [recipient, userId]);
  useEffect(() => {
    if (!userId || !recipient || !recipientFingerprint || fingerprintOwner !== recipient) { setVerifiedRecipientFingerprint(''); setRecipientKeyChanged(false); return; }
    // Trust on first use (see lib/contactKeys.js): no comparing needed before chatting.
    // If the contact's key is different next time, a notice is shown (sending still works).
    try {
      const { verified, changed } = checkContactKey(localStorage, userId, recipient, recipientFingerprint);
      setVerifiedRecipientFingerprint(verified ? recipientFingerprint : '');
      setRecipientKeyChanged(changed);
    } catch { setVerifiedRecipientFingerprint(''); setRecipientKeyChanged(false); }
  }, [userId, recipient, recipientFingerprint, fingerprintOwner]);
  useEffect(() => { if ((tab === 'messages' || bubbleChat) && chatIdentity?.privateKey) loadMessages(); }, [tab, bubbleChat, loadMessages, chatIdentity]);
  // Keep the mini chat pinned to the newest message, like the full page.
  useEffect(() => {
    const el = bubbleMessagesRef.current;
    if (el && bubbleOpen && bubbleChat) el.scrollTop = el.scrollHeight;
  }, [messages, bubbleOpen, bubbleChat]);
  useEffect(() => {
    if (!bubbleOpen) return undefined;
    const onKey = e => { if (e.key === 'Escape') setBubbleOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [bubbleOpen]);
  useEffect(() => {
    if (tab !== 'profile' || !viewProfileId) return;
    setProfileView(v => (v.id === viewProfileId ? { ...v, loading: true } : { id: viewProfileId, data: null, posts: [], followers: 0, following: 0, loading: true }));
    loadProfile(viewProfileId);
  }, [tab, viewProfileId, loadProfile]);
  useEffect(() => {
    if (!userId || tab !== 'people' || !query.trim()) { setSearchResults([]); setSearching(false); return undefined; }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      const term = query.trim().replace(/[\\%_]/g, '\\$&');
      const [handles, names] = await Promise.all([
        supabase.from('profiles').select('*').ilike('handle', `%${term}%`).order('created_at', { ascending: false }).limit(50),
        supabase.from('profiles').select('*').ilike('display_name', `%${term}%`).order('created_at', { ascending: false }).limit(50),
      ]);
      if (!cancelled) {
        const searchError = handles.error || names.error;
        if (searchError) { setError(searchError.message); setSearchResults([]); }
        else setSearchResults([...new Map([...(handles.data || []), ...(names.data || [])].map(person => [person.id, person])).values()]
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 50));
        setSearching(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [userId, tab, query]);
  useEffect(() => {
    if (!userId) return undefined;
    // Keep checking for new activity in background tabs too, so sounds still play.
    const timer = setInterval(() => { loadNotifications(); if (document.visibilityState === 'visible') { if (tab === 'messages' || bubbleChat) loadMessages(); if (tab === 'groups') loadCommunity(); } }, 15000);
    return () => clearInterval(timer);
  }, [userId, tab, bubbleChat, loadMessages, loadNotifications]);
  // Notification sounds: play when something new arrives since the last check —
  // a message, a post, a like or comment on my post, or a new follower.
  const known = useRef(null); // keys of everything that was already there at the last check
  useEffect(() => {
    document.addEventListener('pointerdown', unlockAudio);
    document.addEventListener('keydown', unlockAudio);
    return () => { document.removeEventListener('pointerdown', unlockAudio); document.removeEventListener('keydown', unlockAudio); };
  }, []);
  useEffect(() => { known.current = null; }, [userId]);
  useEffect(() => {
    if (followers === null) return; // notifications haven't loaded yet
    const messageKeys = incoming.map(m => `${m.sender_id}:${m.created_at}`);
    const activityKeys = [
      ...activity.posts.map(p => `post:${p.id}`),
      ...activity.likes.map(l => `like:${l.post_id}:${l.user_id}`),
      ...activity.comments.map(c => `comment:${c.id}`),
      ...followers.map(id => `follow:${id}`),
    ];
    const before = known.current;
    known.current = { messages: new Set(messageKeys), activity: new Set(activityKeys) };
    if (!before) return; // the first load after signing in is not "new"
    // No ding for a chat I'm already looking at.
    const watching = sender => (tab === 'messages' || bubbleChat === sender) && recipient === sender && document.visibilityState === 'visible';
    const newMessage = incoming.some(m => !before.messages.has(`${m.sender_id}:${m.created_at}`) && !watching(m.sender_id));
    const newActivity = activityKeys.some(key => !before.activity.has(key));
    if (newMessage) playSound('message');
    else if (newActivity) playSound('activity');
  }, [incoming, activity, followers]); // eslint-disable-line react-hooks/exhaustive-deps
  const unreadBySender = useMemo(() => {
    const counts = {};
    if (!seen) return counts;
    for (const m of incoming) {
      if (Date.parse(m.created_at) > Date.parse(seen.senders[m.sender_id] || seen.since)) counts[m.sender_id] = (counts[m.sender_id] || 0) + 1;
    }
    return counts;
  }, [incoming, seen]);
  const unreadMessages = Object.values(unreadBySender).reduce((a, b) => a + b, 0);
  const unseenFollowers = useMemo(() => (followers && seen?.followers ? followers.filter(id => !seen.followers.includes(id)) : []), [followers, seen]);
  // Opening People marks new followers as seen, but keeps their "New follower" tag until you leave the tab.
  useEffect(() => {
    if (tab !== 'people') { setNewFollowerIds([]); return; }
    if (!unseenFollowers.length) return;
    setNewFollowerIds(prev => [...new Set([...prev, ...unseenFollowers])]);
    setSeen(s => ({ ...s, followers: [...new Set([...(s.followers || []), ...unseenFollowers])] }));
  }, [tab, unseenFollowers]);
  // Viewing a conversation marks that person's messages as read.
  useEffect(() => {
    if ((tab !== 'messages' && bubbleChat !== recipient) || !recipient || !unreadBySender[recipient]) return;
    const latest = incoming.find(m => m.sender_id === recipient)?.created_at;
    if (latest) setSeen(s => ({ ...s, senders: { ...s.senders, [recipient]: latest } }));
  }, [tab, bubbleChat, recipient, unreadBySender, incoming]);
  const notifications = useMemo(() => {
    if (!seen) return [];
    const readAt = Date.parse(seen.notifAt || seen.since);
    const isNew = at => !!at && Date.parse(at) > readAt;
    const list = [
      ...activity.likes.map(l => { const key = `like:${l.post_id}:${l.user_id}`; const at = seen.firstSeen?.[key]; return { key, kind: 'like', actor: l.user_id, postId: l.post_id, text: l.posts?.body, at, unread: isNew(at) }; }),
      ...activity.comments.map(c => ({ key: `comment:${c.id}`, kind: 'comment', actor: c.author_id, postId: c.post_id, text: c.body, at: c.created_at, unread: isNew(c.created_at) })),
      ...activity.posts.map(p => ({ key: `post:${p.id}`, kind: 'post', actor: p.author_id, postId: p.id, text: p.body, at: p.created_at, unread: isNew(p.created_at) })),
      ...(followers || []).map(id => { const key = `follow:${id}`; return { key, kind: 'follow', actor: id, at: seen.firstSeen?.[key], unread: !!seen.followers && !seen.followers.includes(id) }; }),
    ];
    return list.sort((a, b) => (b.at ? Date.parse(b.at) : 0) - (a.at ? Date.parse(a.at) : 0)).slice(0, 80);
  }, [activity, followers, seen]);
  const unreadNotifications = notifications.filter(n => n.unread).length;
  // Show the unread total on the browser tab, e.g. "(3) CampConnect".
  useEffect(() => {
    const total = userId ? unreadNotifications + unreadMessages : 0;
    document.title = total ? `(${total > 99 ? '99+' : total}) CampConnect` : 'CampConnect - Social Network App';
  }, [userId, unreadNotifications, unreadMessages]);
  // Opening Notifications marks everything as read, but keeps the highlight until you leave the tab.
  useEffect(() => {
    if (tab !== 'notifications') { setFreshNotifs([]); return; }
    const unread = notifications.filter(n => n.unread);
    if (!unread.length) return;
    setFreshNotifs(prev => [...new Set([...prev, ...unread.map(n => n.key)])]);
    // Use the newest item time if it's ahead of this computer's clock, so nothing stays stuck as unread.
    const newest = Math.max(Date.now(), ...unread.map(n => Date.parse(n.at) || 0));
    setSeen(s => ({ ...s, notifAt: new Date(newest).toISOString(), followers: [...new Set([...(s.followers || []), ...(followers || [])])] }));
  }, [tab, notifications, followers]);
  const profileMap = useMemo(() => new Map([...notifyProfiles, ...profiles, ...groupHistory.authors, ...searchResults, ...(selectedProfile ? [selectedProfile] : [])].map(p => [p.id, p])), [notifyProfiles, profiles, groupHistory.authors, searchResults, selectedProfile]);
  const mine = profileMap.get(userId);
  const followingIds = new Set(follows.map(f => f.following_id));
  // Home feed: "Following" shows my posts, posts by people I follow and posts sent to me
  // (group posts stay in the Groups tab); "Everyone" shows every post I'm allowed to see.
  // The choice is remembered per browser.
  const [feedMode, setFeedMode] = useState(() => { try { return localStorage.getItem('campconnect_feed') === 'everyone' ? 'everyone' : 'following'; } catch { return 'following'; } });
  const changeFeedMode = mode => { setFeedMode(mode); try { localStorage.setItem('campconnect_feed', mode); } catch { /* storage unavailable */ } };
  const feedPosts = feedMode === 'everyone' ? posts : posts.filter(post =>
    post.author_id === userId || followingIds.has(post.author_id) || post.audience === 'selected');
  const followerIds = new Set(followers || []);
  const others = [...new Map([...notifyProfiles, ...profiles, ...groupHistory.authors, ...searchResults, ...(selectedProfile ? [selectedProfile] : [])].filter(p => p.id !== userId).map(p => [p.id, p])).values()];
  const filtered = (query.trim() ? searchResults.filter(p => p.id !== userId) : others)
    .sort((a, b) => newFollowerIds.includes(b.id) - newFollowerIds.includes(a.id));
  const contacts = [...others].sort((a, b) => (unreadBySender[b.id] || 0) - (unreadBySender[a.id] || 0));
  const badges = { notifications: unreadNotifications, people: unseenFollowers.length, messages: unreadMessages };
  const badgeText = n => (n > 99 ? '99+' : n);
  // Unread count on the installed app's icon (where the browser supports it).
  const totalUnread = badges.notifications + badges.people + badges.messages;
  useEffect(() => {
    if (!('setAppBadge' in navigator)) return;
    (totalUnread > 0 ? navigator.setAppBadge(totalUnread) : navigator.clearAppBadge()).catch(() => {});
  }, [totalUnread]);
  async function mutate(key, operation, after) {
    setBusy(key); setError('');
    try {
      const result = await operation();
      if (result.error) throw result.error;
      if (after) after();
      await loadCommunity();
      if (tab === 'profile' && viewProfileId) await loadProfile(viewProfileId);
      if (tab === 'post' && focusPost.id) await loadFocusPost(focusPost.id);
    } catch (err) { setError(err.message || t('errAction')); }
    finally { setBusy(''); }
  }
  const savedErrorText = err => (/PGRST205|42P01/.test(`${err?.code} ${err?.message}`) ? t('errSavedPostsSetup') : err?.message || t('errAction'));
  // Save button: an unsaved post opens the "Save to…" picker (like Facebook); a saved one is unsaved.
  async function toggleSavedPost(post) {
    if (!savedPostIds.includes(post.id)) { setSavePicker({ post, newName: '' }); return; }
    setBusy('save');
    setError('');
    try {
      const result = await supabase.from('saved_posts').delete().eq('user_id', userId).eq('post_id', post.id);
      if (result.error) throw result.error;
      setSavedPostIds(prev => prev.filter(id => id !== post.id));
      setSavedPostCollections(prev => { const next = { ...prev }; delete next[post.id]; return next; });
      setFlash(t('postUnsaved'));
    } catch (err) { setError(savedErrorText(err)); } finally { setBusy(''); }
  }
  // Save a post straight into a collection (no collection = just save it, shown under "All").
  async function savePostTo(post, collection) {
    setBusy('save');
    setError('');
    try {
      const { error: insertError } = await supabase.from('saved_posts').insert({ user_id: userId, post_id: post.id, collection_id: collection?.id || null });
      if (insertError) throw insertError;
      setSavedPostIds(prev => [post.id, ...prev.filter(id => id !== post.id)]);
      setSavedPostCollections(prev => ({ ...prev, [post.id]: collection?.id || null }));
      setSavePicker(null);
      setFlash(collection ? t('savedToCollection', { name: collection.name }) : t('postSaved'));
    } catch (err) { setError(savedErrorText(err)); } finally { setBusy(''); }
  }
  async function createCollectionAndSave(e) {
    e.preventDefault();
    const name = savePicker.newName.trim();
    if (!name) return;
    setBusy('save');
    setError('');
    let created = null;
    try {
      const { data, error: insertError } = await supabase.from('saved_collections').insert({ user_id: userId, name }).select('id,name').single();
      if (insertError) throw insertError;
      created = data;
      setSavedCollections(prev => [...prev, data]);
    } catch (err) {
      setError(err?.code === '23505' ? t('savedCollectionExists') : savedErrorText(err));
      setBusy('');
      return;
    }
    setBusy('');
    await savePostTo(savePicker.post, created);
  }
  async function createSavedCollection(e) {
    e.preventDefault();
    const name = newSavedCollection.trim();
    if (!name) return;
    setBusy('saved-collection');
    setError('');
    try {
      const { data, error: insertError } = await supabase.from('saved_collections').insert({ user_id: userId, name }).select('id,name').single();
      if (insertError) throw insertError;
      setSavedCollections(prev => [...prev, data]);
      setSavedCollectionFilter(data.id);
      setNewSavedCollection('');
      setFlash(t('savedCollectionCreated'));
    } catch (err) {
      setError(/PGRST205|42P01/.test(`${err?.code} ${err?.message}`)
        ? t('errSavedPostsSetup')
        : err?.code === '23505' ? t('savedCollectionExists') : err.message || t('errAction'));
    } finally { setBusy(''); }
  }
  // Deleting a collection keeps its posts saved: the database sets their collection
  // to "No collection" (saved_posts.collection_id is ON DELETE SET NULL in 0017).
  async function deleteSavedCollection(collection) {
    setBusy('saved-collection');
    setError('');
    try {
      const { error: deleteError } = await supabase.from('saved_collections').delete().eq('id', collection.id).eq('user_id', userId);
      if (deleteError) throw deleteError;
      setSavedCollections(prev => prev.filter(c => c.id !== collection.id));
      setSavedPostCollections(prev => Object.fromEntries(Object.entries(prev).map(([postId, c]) => [postId, c === collection.id ? null : c])));
      setSavedCollectionFilter('all');
      setFlash(t('collectionDeleted', { name: collection.name }));
    } catch (err) {
      setError(/PGRST205|42P01/.test(`${err?.code} ${err?.message}`) ? t('errSavedPostsSetup') : err.message || t('errAction'));
    } finally { setBusy(''); }
  }
  async function assignSavedCollection(postId, collectionId) {
    const nextCollectionId = collectionId || null;
    setBusy('saved-collection');
    setError('');
    try {
      const { error: updateError } = await supabase.from('saved_posts').update({ collection_id: nextCollectionId }).eq('user_id', userId).eq('post_id', postId);
      if (updateError) throw updateError;
      setSavedPostCollections(prev => ({ ...prev, [postId]: nextCollectionId }));
      const target = savedCollections.find(collection => collection.id === nextCollectionId);
      setFlash(target ? t('movedToCollection', { name: target.name }) : t('removedFromCollection'));
    } catch (err) {
      setError(/PGRST205|42P01/.test(`${err?.code} ${err?.message}`)
        ? t('errSavedPostsSetup')
        : err.message || t('errAction'));
    } finally { setBusy(''); }
  }
  // Storage missing (0005 not run yet) shows a setup hint instead of a raw error.
  const imageErrorText = err => (/bucket not found|image_path|avatar_path|PGRST204|42703/i.test(`${err?.message} ${err?.code}`) ? t('errImageSetup') : err?.message || t('errAction'));
  const editErrorText = err => (/image_paths|PGRST202|PGRST204|42501|42703/i.test(`${err?.message} ${err?.code}`) ? t('errEditSetup') : imageErrorText(err));
  const commentErrorText = err => (/image_path|sticker_id|comments_body_or_attachment|PGRST204|42501|42703/i.test(`${err?.message} ${err?.code}`) ? t('errCommentSetup') : imageErrorText(err));
  // Cleanup is best-effort: a failed deletion must never undo a saved post/photo
  // or hide the original upload/update error. Notices survive data refreshes.
  async function cleanupImages(bucket, paths) {
    try { await removeImages(bucket, paths); }
    catch { setNotice(t('imageCleanupWarning')); }
  }
  // Turn picked files into previews, keeping the total at MAX_IMAGES.
  function pickImages(e, existingCount, add) {
    const files = [...(e.target.files || [])]; e.target.value = '';
    if (postAudience !== 'school' && e.target === postImageInput.current) { setError(t('restrictedTextOnly')); return; }
    if (!files.length) return;
    if (files.some(f => !isImageFile(f))) { setError(t('errImageType')); return; }
    const room = MAX_IMAGES - existingCount;
    if (files.length > room) setError(t('imagesLimit', { n: MAX_IMAGES }));
    if (room > 0) add(files.slice(0, room).map(file => ({ file, preview: URL.createObjectURL(file) })));
  }
  const dropPreviews = items => items.forEach(item => URL.revokeObjectURL(item.preview));
  function chooseCommentImage(e, postId, audience) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (audience !== 'school') { setError(t('restrictedTextOnly')); return; }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setError(t('errCommentImageType')); return; }
    const image = { file, preview: URL.createObjectURL(file) };
    if (editingComment?.postId === postId) {
      if (editingComment.image?.preview) dropPreviews([editingComment.image]);
      setEditingComment(prev => ({ ...prev, image, imagePath: '' }));
    } else {
      const previous = commentMedia[postId]?.image;
      if (previous?.preview) dropPreviews([previous]);
      setCommentMedia(prev => ({ ...prev, [postId]: { ...prev[postId], image } }));
    }
  }
  function removeCommentImage(postId) {
    if (editingComment?.postId === postId) {
      if (editingComment.image?.preview) dropPreviews([editingComment.image]);
      setEditingComment(prev => ({ ...prev, image: null, imagePath: '' }));
      return;
    }
    const image = commentMedia[postId]?.image;
    if (image?.preview) dropPreviews([image]);
    setCommentMedia(prev => ({ ...prev, [postId]: { ...prev[postId], image: null } }));
  }
  function chooseCommentSticker(postId, stickerId) {
    if (editingComment?.postId === postId) {
      setEditingComment(prev => ({ ...prev, stickerId: prev.stickerId === stickerId ? '' : stickerId }));
      setStickerPickerPost('');
      return;
    }
    setCommentMedia(prev => ({
      ...prev,
      [postId]: { ...prev[postId], stickerId: prev[postId]?.stickerId === stickerId ? '' : stickerId },
    }));
    setStickerPickerPost('');
  }
  async function uploadCommentImage(file) {
    return uploadImage(POST_IMAGE_BUCKET, userId, await shrinkImage(file, 1200));
  }
  function startEditComment(comment, postId, audience) {
    if (editingComment?.image?.preview) dropPreviews([editingComment.image]);
    setEditingComment({
      id: comment.id, postId, body: comment.body, imagePath: comment.image_path || '', originalImagePath: comment.image_path || '',
      stickerId: comment.sticker_id || '', image: null, audience,
    });
    setStickerPickerPost('');
  }
  function cancelEditComment() {
    if (editingComment?.image?.preview) dropPreviews([editingComment.image]);
    setEditingComment(null);
  }
  const removePostImage = index => setPostImages(prev => { dropPreviews([prev[index]]); return prev.filter((_, i) => i !== index); });
  async function uploadPostImages(items) {
    const paths = [];
    try {
      for (const item of items) paths.push(await uploadImage(POST_IMAGE_BUCKET, userId, await shrinkImage(item.file, 1600)));
      return paths;
    } catch (err) { await cleanupImages(POST_IMAGE_BUCKET, paths); throw err; }
  }
  async function publish(e) {
    e.preventDefault(); const body = postText.trim();
    if ((!body && !postImages.length) || body.length > MAX_POST) return;
    if (postAudience !== 'school' && (!body || postImages.length)) { setError(t('restrictedTextOnly')); return; }
    if (postAudience === 'selected' && !chosenStudents.length) { setError(t('chooseRecipients')); return; }
    if (postAudience === 'group' && !postGroup) { setError(t('chooseGroup')); return; }
    setBusy('post'); setError('');
    let paths = [];
    let saved = false;
    try {
      paths = await uploadPostImages(postImages);
      const { error: err } = await supabase.rpc('create_audience_post', {
        p_body: body, p_audience: postAudience,
        p_user_ids: postAudience === 'selected' ? chosenStudents.map(p => p.id) : null,
        p_group_id: postAudience === 'group' ? postGroup : null,
        p_image_paths: paths,
      });
      if (err) throw err;
      saved = true;
      setPostText(''); dropPreviews(postImages); setPostImages([]); setChosenStudents([]); setAudienceQuery('');
      await loadCommunity();
    } catch (err) {
      if (!saved) await cleanupImages(POST_IMAGE_BUCKET, paths);
      setError(paths.length > 1 ? editErrorText(err) : imageErrorText(err));
    } finally { setBusy(''); }
  }
  async function postToBoard(e) {
    e.preventDefault(); const body = boardText.trim();
    if (!body || body.length > MAX_POST || !currentGroup) return;
    setBusy('board'); setError('');
    try {
      if (boardReply) {
        // Quote-reply: the RPC snapshots the quoted post's text server-side.
        const { error: err } = await supabase.rpc('create_quoted_group_post', {
          p_body: body, p_group_id: currentGroup.id, p_quoted_post_id: boardReply.id,
        });
        if (err) {
          if (err.code === 'PGRST202' || /could not find the function/i.test(err.message || '')) {
            throw new Error(t('errMessageActionsSetup'));
          }
          throw err;
        }
        setBoardReply(null);
      } else {
        const { error: err } = await supabase.rpc('create_audience_post', {
          p_body: body, p_audience: 'group', p_user_ids: null, p_group_id: currentGroup.id, p_image_paths: [],
        });
        if (err) throw err;
      }
      setBoardText(''); await loadCommunity();
    } catch (err) { setError(err.message || t('errAction')); }
    finally { setBusy(''); }
  }
  async function createGroup(e) {
    e.preventDefault();
    if (!groupName.trim()) return;
    setBusy('group'); setError('');
    try {
      const { data, error: err } = await supabase.rpc('create_student_group', { p_name: groupName.trim() });
      if (err) throw err;
      setGroupName(''); setShowCreateGroup(false); setActiveGroup(data); setGroupView('thread');
      await loadCommunity();
    } catch (err) { setError(err.message || t('errAction')); }
    finally { setBusy(''); }
  }
  async function submitReport(reason, note) {
    const target = reportTarget; if (!target) return;
    setBusy('report'); setError('');
    const { error: err } = await supabase.rpc('report_content', { p_target_type: target.type, p_target_id: target.id, p_reason: reason, p_note: note });
    setBusy('');
    if (err) { setError(err.message || t('errAction')); return; }
    setReportTarget(null); setFlash(t('reportSent'));
  }
  async function renameGroup(e) {
    e.preventDefault();
    const name = groupEditName.trim();
    if (!name || !currentGroup) return;
    setBusy('group'); setError('');
    try {
      const { error: err } = await supabase.rpc('rename_student_group', { p_group_id: currentGroup.id, p_name: name });
      if (err) throw err;
      setGroupEditName(null); await loadCommunity();
    } catch (err) { setError(err.message || t('errAction')); }
    finally { setBusy(''); }
  }
  async function changeGroupAvatar(e) {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file || !currentGroup) return;
    if (!isImageFile(file)) { setError(t('errImageType')); return; }
    const oldPath = currentGroup.avatar_path;
    setBusy('group-photo'); setError('');
    let newPath = null;
    let saved = false;
    try {
      newPath = await uploadImage(AVATAR_BUCKET, userId, await shrinkImage(file, 512, true));
      const { error: err } = await supabase.rpc('set_student_group_avatar', { p_group_id: currentGroup.id, p_avatar_path: newPath });
      if (err) throw err;
      saved = true;
      await cleanupImages(AVATAR_BUCKET, oldPath ? [oldPath] : []);
      await loadCommunity();
    } catch (err) {
      if (!saved && newPath) await cleanupImages(AVATAR_BUCKET, [newPath]);
      setError(imageErrorText(err));
    } finally { setBusy(''); }
  }
  async function changeGroupMember(groupId, personId, remove = false) {
    setBusy('group-member'); setError('');
    try {
      const { error: err } = await supabase.rpc(remove ? 'remove_student_group_member' : 'add_student_group_member', {
        p_group_id: groupId, p_user_id: personId,
      });
      if (err) throw err;
      setMemberQuery(''); await loadCommunity();
    } catch (err) { setError(err.message || t('errAction')); }
    finally { setBusy(''); }
  }
  // Owner deletes the whole group; anyone else leaves it.
  async function leaveOrDeleteGroup(group) {
    const owner = group.owner_id === userId;
    setBusy('group'); setError('');
    try {
      const { data, error: err } = await supabase.rpc(owner ? 'delete_student_group' : 'leave_student_group', { p_group_id: group.id });
      if (err) throw err;
      if (owner && data) await cleanupImages(AVATAR_BUCKET, [data]);
      setShowGroupInfo(false); setGroupEditName(null); setActiveGroup('');
      await loadCommunity();
      setFlash(t(owner ? 'groupDeleted' : 'leftGroup'));
    } catch (err) {
      const missing = /could not find the function|PGRST202/i.test(err?.message || '') || err?.code === 'PGRST202';
      setError(missing ? t('errGroupLeaveSetup') : err.message || t('errAction'));
    } finally { setBusy(''); }
  }
  const deletePost = post => mutate('delete', async () => {
    const result = await supabase.from('posts').delete().eq('id', post.id);
    if (!result.error) await cleanupImages(POST_IMAGE_BUCKET, postImagePaths(post));
    if (!result.error) setGroupHistory(history => ({ ...history, posts: history.posts.filter(item => item.id !== post.id) }));
    return result;
  }, () => { if (tab === 'post') setTab('feed'); });
  async function startEditPost(post) {
    setMenuPost('');
    setBusy('edit');
    setError('');
    try {
      let recipients = [];
      if (post.audience === 'selected') {
        const { data: recipientRows, error: recipientError } = await supabase.from('post_recipients').select('user_id').eq('post_id', post.id);
        if (recipientError) throw recipientError;
        const recipientIds = (recipientRows || []).map(row => row.user_id);
        if (recipientIds.length) {
          const { data: profilesForRecipients, error: profilesError } = await supabase.from('profiles').select('id,handle,display_name,avatar_path').in('id', recipientIds);
          if (profilesError) throw profilesError;
          recipients = profilesForRecipients || [];
        }
      }
      const paths = postImagePaths(post);
      setEditingPost({
        id: post.id, audience: post.audience || 'school', groupId: post.group_id || '',
        recipients, createdAt: post.created_at, body: post.body || '', keep: paths, added: [], original: paths,
      });
      setAudienceQuery('');
      setEditAudienceQuery('');
    } catch (err) { setError(err.message || t('errAction')); }
    finally { setBusy(''); }
  }
  function cancelEditPost() {
    if (editingPost) dropPreviews(editingPost.added);
    setEditingPost(null);
  }
  async function saveEditPost(e) {
    e.preventDefault();
    const { id, keep, added, original } = editingPost;
    const body = editingPost.body.trim();
    if ((!body && !keep.length && !added.length) || body.length > MAX_POST) return;
    if (editingPost.audience !== 'school' && (!body || keep.length || added.length)) { setError(t('restrictedTextOnly')); return; }
    if (editingPost.audience === 'selected' && !editingPost.recipients.length) { setError(t('chooseRecipients')); return; }
    if (editingPost.audience === 'group' && !editingPost.groupId) { setError(t('chooseGroup')); return; }
    setBusy('edit'); setError('');
    let newPaths = [];
    let saved = false;
    try {
      if (editingPost.audience === 'school') newPaths = await uploadPostImages(added);
      const { error: err } = await supabase.rpc('edit_audience_post', buildAudienceEditPayload(editingPost, newPaths));
      if (err) throw err;
      saved = true;
      await cleanupImages(POST_IMAGE_BUCKET, original.filter(p => !keep.includes(p)));
      dropPreviews(added); setEditingPost(null);
      await loadCommunity();
      if (tab === 'profile' && viewProfileId) await loadProfile(viewProfileId);
      if (tab === 'post') await loadFocusPost(id);
    } catch (err) {
      if (!saved) await cleanupImages(POST_IMAGE_BUCKET, newPaths);
      setError(editErrorText(err));
    } finally { setBusy(''); }
  }
  async function changeAvatar(e) {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    if (!isImageFile(file)) { setError(t('errImageType')); return; }
    const oldPath = profileView.data?.avatar_path;
    setBusy('photo'); setError('');
    let newPath = null;
    let saved = false;
    try {
      newPath = await uploadImage(AVATAR_BUCKET, userId, await shrinkImage(file, 512, true));
      const { data, error: err } = await supabase.from('profiles').update({ avatar_path: newPath }).eq('id', userId).select('id');
      if (err) throw err;
      if (!data?.length) throw new Error(t('errAction'));
      saved = true;
      await cleanupImages(AVATAR_BUCKET, oldPath ? [oldPath] : []);
      setFlash(t('photoUpdated'));
      await Promise.all([loadProfile(userId), loadCommunity()]);
    } catch (err) {
      if (!saved && newPath) await cleanupImages(AVATAR_BUCKET, [newPath]);
      setError(imageErrorText(err));
    } finally { setBusy(''); }
  }
  async function removeAvatar() {
    const oldPath = profileView.data?.avatar_path;
    if (!oldPath) return;
    setBusy('photo'); setError('');
    try {
      const { data, error: err } = await supabase.from('profiles').update({ avatar_path: null }).eq('id', userId).select('id');
      if (err) throw err;
      if (!data?.length) throw new Error(t('errAction'));
      await cleanupImages(AVATAR_BUCKET, [oldPath]);
      await Promise.all([loadProfile(userId), loadCommunity()]);
    } catch (err) { setError(imageErrorText(err)); }
    finally { setBusy(''); }
  }
  // Posts older than the feed are not covered by loadCommunity.
  async function refreshPostCount(postId) {
    const { data } = await supabase.from('post_counts').select('post_id,like_count,comment_count').eq('post_id', postId);
    if (data) setCounts(prev => mergeRows(prev, data, 'post_id'));
  }
  async function addComment(e, id, audience) {
    e.preventDefault();
    const body = (commentText[id] || '').trim();
    const media = commentMedia[id] || {};
    if ((!body && !media.image && !media.stickerId) || body.length > MAX_COMMENT) return;
    if (media.image && audience !== 'school') { setError(t('restrictedTextOnly')); return; }
    setBusy('comment'); setError('');
    let imagePath = null;
    let saved = false;
    try {
      if (media.image) imagePath = await uploadCommentImage(media.image.file);
      const quote = commentQuote[id];
      const row = {
        post_id: id, author_id: userId, body, image_path: imagePath, sticker_id: media.stickerId || null,
        ...(quote ? { quoted_comment_id: quote.id } : {}),
      };
      let { error: err } = await supabase.from('comments').insert(row);
      // Pre-0023 databases reject the unknown column; retry without the
      // quote so commenting itself never breaks before the migration runs.
      if (err && quote && /quoted_comment_id/.test(err.message || '')) {
        delete row.quoted_comment_id;
        ({ error: err } = await supabase.from('comments').insert(row));
      }
      if (err) throw err;
      saved = true;
      if (quote) setCommentQuote(prev => ({ ...prev, [id]: null }));
      if (media.image) dropPreviews([media.image]);
      setCommentText(prev => ({ ...prev, [id]: '' }));
      setCommentMedia(prev => ({ ...prev, [id]: { image: null, stickerId: '' } }));
      await Promise.all([loadComments(id), loadCommunity(), refreshPostCount(id)]);
    } catch (err) {
      if (imagePath && !saved) await cleanupImages(POST_IMAGE_BUCKET, [imagePath]);
      setError(commentErrorText(err));
    } finally { setBusy(''); }
  }
  async function saveComment(e) {
    e.preventDefault();
    const current = editingComment;
    if (!current) return;
    const body = current.body.trim();
    if ((!body && !current.image && !current.imagePath && !current.stickerId) || body.length > MAX_COMMENT) return;
    if ((current.image || current.imagePath) && current.audience !== 'school') { setError(t('restrictedTextOnly')); return; }
    setBusy('comment-edit'); setError('');
    let uploadedPath = '';
    let saved = false;
    // imagePath is already empty when the photo was removed or replaced.
    const oldImagePath = current.originalImagePath;
    try {
      if (current.image) uploadedPath = await uploadCommentImage(current.image.file);
      const { data, error: err } = await supabase.from('comments')
        .update({
          body, image_path: uploadedPath || current.imagePath || null, sticker_id: current.stickerId || null,
        })
        .eq('id', current.id).eq('author_id', userId).select('id');
      if (err) throw err;
      if (!data?.length) throw new Error(t('errAction'));
      saved = true;
      if (current.image?.preview) dropPreviews([current.image]);
      const nextImagePath = uploadedPath || current.imagePath || '';
      if (oldImagePath && oldImagePath !== nextImagePath) await cleanupImages(POST_IMAGE_BUCKET, [oldImagePath]);
      setEditingComment(null);
      await Promise.all([loadComments(current.postId), loadCommunity()]);
    } catch (err) {
      if (uploadedPath && !saved) await cleanupImages(POST_IMAGE_BUCKET, [uploadedPath]);
      setError(commentErrorText(err));
    } finally { setBusy(''); }
  }
  async function deleteComment(comment, postId) {
    setBusy('comment-delete'); setError('');
    try {
      const { data, error: err } = await supabase.from('comments').delete().eq('id', comment.id).eq('author_id', userId).select('id');
      if (err) throw err;
      if (!data?.length) throw new Error(t('errAction'));
      if (comment.image_path) await cleanupImages(POST_IMAGE_BUCKET, [comment.image_path]);
      await Promise.all([loadComments(postId), loadCommunity(), refreshPostCount(postId)]);
    } catch (err) { setError(commentErrorText(err)); }
    finally { setBusy(''); }
  }
  // Switching conversations abandons a half-written reply or edit and swaps in
  // the new contact's own draft. Passing a draft replaces whatever was there.
  function selectRecipient(id, draft) {
    if (id !== recipient || draft !== undefined) {
      if (recipient && id !== recipient) messageDrafts.current[recipient] = editingMessage ? '' : messageText;
      setReplyToMessage(null); setEditingMessage(null);
      setMessageText(draft ?? messageDrafts.current[id] ?? '');
    }
    setRecipient(id);
  }
  function messageActionError(err) {
    if (err instanceof MessageActionsSetupError) return t('errMessageActionsSetup');
    return err.message || t('errMessage');
  }
  async function sendMessage(e) {
    e.preventDefault(); const body = messageText.trim();
    if (!recipient || !body || body.length > MAX_MESSAGE) return;
    if (!recipientFingerprint) { setError(t('contactKeyMissing')); return; }
    const target = recipient;
    setBusy('message'); setError('');
    try {
      if (editingMessage) {
        await editEncryptedMessage(supabase, userId, editingMessage, body, chatIdentity);
      } else {
        const meta = replyToMessage ? {
          replyTo: { id: replyToMessage.id, senderId: replyToMessage.sender_id, snippet: replyToMessage.text },
        } : null;
        await sendEncryptedMessage(supabase, userId, recipient, body, chatIdentity, recipientFingerprint, meta);
      }
      // Another chat may have been opened while this was sending; leave its text alone.
      if (recipientRef.current !== target) { delete messageDrafts.current[target]; return; }
      setEditingMessage(null); setReplyToMessage(null); setMessageText('');
      await loadMessages();
    } catch (err) { setError(messageActionError(err)); }
    finally { setBusy(''); }
  }
  function startReplyMessage(message) {
    if (editingMessage) { setEditingMessage(null); setMessageText(''); }
    setReplyToMessage(message);
  }
  function startEditMessage(message) {
    setReplyToMessage(null);
    setEditingMessage(message);
    setMessageText(message.text);
  }
  async function removeMessage(message) {
    setBusy('message-delete'); setError('');
    try {
      await deleteEncryptedMessage(supabase, message.id);
      if (editingMessage?.id === message.id) { setEditingMessage(null); setMessageText(''); }
      if (replyToMessage?.id === message.id) setReplyToMessage(null);
      await loadMessages();
    } catch (err) { setError(messageActionError(err)); }
    finally { setBusy(''); }
  }
  // Forwarding re-encrypts the decrypted text on this device to the chosen
  // student, marked as forwarded inside the new message's ciphertext. For a
  // group board post the caller restricts the picker to group members, so
  // group content never travels to someone outside the group.
  async function forwardMessageTo(person) {
    const state = forwardState;
    if (!state) return;
    setForwardState(null); setForwardQuery('');
    setBusy('message'); setError('');
    try {
      const key = await getRecipientChatKey(supabase, person.id);
      if (!key) throw new Error('This student has not enabled encrypted chat yet.');
      await sendEncryptedMessage(supabase, userId, person.id, state.text, chatIdentity, key.fingerprint, { forwarded: true });
      if (person.id === recipient) await loadMessages();
      setFlash(t('forwarded'));
    } catch (err) { setError(messageActionError(err)); }
    finally { setBusy(''); }
  }
  async function enableChat() {
    setBusy('chat-key'); setError('');
    try {
      const identity = await registerChatIdentity(supabase, userId, signInPasswordRef.current);
      setChatIdentity(identity);
      if (identity.passwordBackupSaved) setPwBackup('current');
    } catch (err) { setError(err.message || t('errMessage')); }
    finally { setBusy(''); }
  }
  async function restoreChat(e) {
    e.preventDefault(); setBusy('chat-restore'); setError('');
    const code = recoveryInput.trim();
    try {
      const identity = await recoverChatIdentity(supabase, userId, code);
      setChatIdentity(identity); setRecoveryInput('');
      // If this session knows the account password, (re)create the password
      // backup from the just-recovered key — this is also how a backup left
      // behind by an email password reset becomes usable again.
      if (signInPasswordRef.current &&
          await refreshPasswordBackupAfterRestore(supabase, userId, identity, signInPasswordRef.current, code)) {
        setPwBackup('current');
      }
    } catch (err) { setError(err.message || t('errMessage')); }
    finally { setBusy(''); }
  }
  async function restoreChatWithPassword(e) {
    e.preventDefault(); setBusy('chat-restore-password'); setPwRestoreError(''); setError('');
    try {
      const identity = await recoverChatIdentityWithPassword(supabase, userId, restorePassword);
      if (!identity) { setPwRestoreError(t('noPasswordBackup')); return; }
      // The typed password may be the one from before an account-password
      // change: it opened the backup, but the backup must not stay locked
      // to it. When this session knows the current sign-in password (already
      // verified by Supabase auth) and it differs, re-wrap the backup under
      // it so the next device accepts the new password. Never replace the
      // known current password with the older typed one.
      const signInPassword = signInPasswordRef.current;
      let backupOpensWithCurrent = !signInPassword || signInPassword === restorePassword;
      if (signInPassword && signInPassword !== restorePassword) {
        backupOpensWithCurrent = await refreshPasswordBackupAfterRestore(
          supabase, userId, identity, signInPassword, identity.recoveryCode);
      }
      if (!signInPassword) signInPasswordRef.current = restorePassword;
      setChatIdentity(identity); setRestorePassword('');
      if (backupOpensWithCurrent) setPwBackup('current');
    } catch (err) {
      // A wrong password must only show the localized hint — the recovery
      // code form below stays untouched and fully usable.
      if (err instanceof PasswordBackupError) setPwRestoreError(t('wrongPasswordRestore'));
      else setError(err.message || t('errMessage'));
    } finally { setBusy(''); }
  }
  // The password is about to lock a chat backup, so make sure it is the real one.
  async function confirmRevealPassword() {
    const { error: err } = await supabase.auth.signInWithPassword({ email: session.user.email, password: revealPassword });
    if (err) throw err.code === 'invalid_credentials' || err.status === 400 ? new Error(t('errWrongPassword')) : err;
    signInPasswordRef.current = revealPassword;
  }
  async function showRecoveryCode(e) {
    e.preventDefault(); setBusy('reveal-code'); setRevealError('');
    try {
      await confirmRevealPassword();
      const result = await revealRecoveryCode(supabase, userId, revealPassword);
      if (result.status === 'ok') {
        setRevealedCode(result.recoveryCode); setRevealNeedsCode(false); setPwBackup('current');
      } else if (result.status === 'needs-code') {
        // No stored copy of the code yet (older backup, or the password
        // backup could not be created at setup): ask for the code once so it
        // can be stored inside a new password backup.
        setRevealNeedsCode(true); setRevealError(t('recoveryCodeNeedsCode'));
      } else {
        setRevealError(t('recoveryCodeUnavailable'));
      }
    } catch (err) { setRevealError(err.message || t('errAction')); }
    finally { setBusy(''); }
  }
  async function saveAndShowRecoveryCode(e) {
    e.preventDefault(); setBusy('reveal-code-save'); setRevealError('');
    const code = revealCodeInput.trim();
    try {
      await confirmRevealPassword();
      const saved = await createPasswordBackupFromCode(supabase, userId, code, revealPassword);
      if (!saved) { setRevealError(t('recoveryCodeUnavailable')); return; }
      // The code the user just typed is verified by createPasswordBackupFromCode
      // (it decrypts the code-wrapped backup first), so it is safe to show.
      setRevealedCode(code); setRevealCodeInput(''); setRevealNeedsCode(false); setPwBackup('current');
    } catch (err) { setRevealError(err.message || t('errAction')); }
    finally { setBusy(''); }
  }
  async function copyRevealedCode() {
    try { await navigator.clipboard.writeText(revealedCode); setCodeCopied(true); }
    catch { setRevealError(t('errAction')); }
  }
  async function resetChat() {
    askConfirm(t('confirmResetChat'), t('resetChatKey'), async () => {
      setBusy('chat-reset'); setError('');
      try {
        const identity = await resetChatIdentity(supabase, userId, signInPasswordRef.current);
        setChatIdentity(identity); setRevealedCode(''); setRevealOpen(false);
        setMessages([]); setRecipientKey(null); setRecipientFingerprint('');
        setPwBackup(identity.passwordBackupSaved ? 'current' : 'none');
      } catch (err) { setError(err.message || t('errMessage')); }
      finally { setBusy(''); }
    });
  }
  function verifyRecipientKey() {
    if (!userId || !recipient || !recipientFingerprint) return;
    try { verifyContactKey(localStorage, userId, recipient, recipientFingerprint); }
    catch { setError(t('cannotRememberKey')); }
    setVerifiedRecipientFingerprint(recipientFingerprint); setRecipientKeyChanged(false);
  }
  // Dismisses the "key changed" notice by remembering the contact's new key.
  function acceptRecipientKey() {
    if (!userId || !recipient || !recipientFingerprint) return;
    try { acceptContactKey(localStorage, userId, recipient, recipientFingerprint); }
    catch { /* storage unavailable: the notice returns after a reload */ }
    setRecipientKeyChanged(false);
  }
  // Works from the chat header (current contact) and from a profile page.
  async function toggleBlock(targetId = recipient) {
    if (!targetId) return;
    const blocked = blockedIds.includes(targetId);
    setBusy('block'); setError('');
    try {
      const operation = blocked
        ? supabase.from('user_blocks').delete().eq('blocker_id', userId).eq('blocked_id', targetId)
        : supabase.from('user_blocks').insert({ blocker_id: userId, blocked_id: targetId });
      const { error: err } = await operation;
      if (err) throw err;
      setBlockedIds(prev => blocked ? prev.filter(id => id !== targetId) : [...prev, targetId]);
    } catch (err) { setError(err.message || t('errAction')); }
    finally { setBusy(''); }
  }
  function openNotification(n) {
    if (n.kind === 'follow') { openProfile(n.actor); return; }
    if (n.kind === 'comment') { setOpenComments(prev => ({ ...prev, [n.postId]: true })); loadComments(n.postId); }
    openPost(n.postId);
  }
  // Sharing: every post has its own link, e.g. https://…/CampConnect/?post=<id>
  const postLink = id => `${window.location.origin}${window.location.pathname}?post=${id}`;
  const postIdFromLink = url => {
    try {
      const u = new URL(url);
      return u.origin === window.location.origin && u.pathname === window.location.pathname ? u.searchParams.get('post') : null;
    } catch { return null; }
  };
  async function copyPostLink(post) {
    setMenuPost('');
    const link = postLink(post.id);
    try { await navigator.clipboard.writeText(link); }
    catch {
      // Older or locked-down browsers: fall back to a hidden text box.
      const box = Object.assign(document.createElement('textarea'), { value: link });
      document.body.append(box); box.select(); document.execCommand('copy'); box.remove();
    }
    setFlash(t('linkCopied'));
  }
  async function nativeShare(post) {
    setMenuPost('');
    try { await navigator.share({ title: 'CampConnect', text: post.body ? snip(post.body, 100) : t('sharedPostIntro'), url: postLink(post.id) }); }
    catch { /* the person closed the share sheet */ }
  }
  async function sendShare(person) {
    const post = shareTarget;
    setShareTarget(null); setShareQuery('');
    selectRecipient(person.id, `${t('sharedPostIntro')}\n${postLink(post.id)}`); setTab('messages');
    setFlash(t('shareDraftReady'));
  }
  // Instagram-style heart on a comment: optimistic toggle, rolled back on error.
  async function toggleCommentLike(comment) {
    const liked = commentLikeState.mine.includes(comment.id);
    setCommentLikeState(prev => toggleCommentLikeState(prev, comment.id));
    const { error: err } = liked
      ? await supabase.from('comment_likes').delete().eq('comment_id', comment.id).eq('user_id', userId)
      : await supabase.from('comment_likes').insert({ comment_id: comment.id, user_id: userId });
    if (err) {
      setCommentLikeState(prev => toggleCommentLikeState(prev, comment.id));
      if (/PGRST205|42P01|comment_likes/.test(`${err.code} ${err.message}`)) {
        setCommentLikesReady(false);
        setError(t('errCommentLikesSetup'));
      } else setError(err.message || t('errAction'));
    }
  }
  // Who hearted this post: fetched fresh each time the count is tapped.
  async function openLikers(post) {
    setLikersTarget({ post, people: [], loading: true });
    const { data, error: err } = await supabase.from('likes')
      .select('user_id').eq('post_id', post.id);
    if (err) { setLikersTarget(null); setError(err.message || t('errAction')); return; }
    const ids = [...new Set((data || []).map(l => l.user_id))];
    let people = [];
    if (ids.length) {
      const { data: profiles, error: profileError } = await supabase
        .from('profiles').select('*').in('id', ids);
      if (profileError) { setLikersTarget(null); setError(profileError.message); return; }
      people = profiles || [];
      setProfiles(prev => [...new Map([...prev, ...people].map(p => [p.id, p])).values()]);
    }
    setLikersTarget(prev => (prev?.post.id === post.id ? { post, people, loading: false } : prev));
  }
  // Share a school-wide post to my own profile/feed as a quote-repost.
  async function shareToProfile(e) {
    e.preventDefault();
    const post = shareToFeedTarget;
    if (!post || busy !== '') return;
    setBusy('share'); setError('');
    try {
      const { error: err } = await supabase.rpc('create_shared_post', {
        p_body: shareCaption.trim(), p_quoted_post_id: post.id,
      });
      if (err) {
        if (err.code === 'PGRST202' || /could not find the function/i.test(err.message || '')) {
          throw new Error(t('errShareSetup'));
        }
        throw err;
      }
      setShareToFeedTarget(null); setShareCaption('');
      setFlash(t('sharedToProfile'));
      await loadCommunity();
      setTab('feed'); window.scrollTo({ top: 0 });
    } catch (err) { setError(err.message || t('errAction')); }
    finally { setBusy(''); }
  }
  const loadFocusPost = useCallback(async id => {
    const { data, error: err } = await supabase.from('posts').select('*').eq('id', id).maybeSingle();
    if (err) { setError(err.message); setFocusPost({ id, post: null, loading: false }); return; }
    if (data) {
      const [authorResult, countResult, likeResult] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', data.author_id).maybeSingle(),
        supabase.from('post_counts').select('post_id,like_count,comment_count').eq('post_id', id),
        supabase.from('likes').select('post_id,user_id').eq('user_id', userId).eq('post_id', id),
      ]);
      if (authorResult.data) setProfiles(prev => mergeRows(prev, [authorResult.data], 'id'));
      if (!countResult.error) setCounts(prev => mergeRows(prev, countResult.data || [], 'post_id'));
      if (!likeResult.error) setLikes(prev => [...prev.filter(l => l.post_id !== id), ...(likeResult.data || [])]);
    }
    setFocusPost({ id, post: data, loading: false });
  }, [userId]);
  function openPost(id) {
    setFocusPost(prev => (prev.id === id ? prev : { id, post: null, loading: true }));
    setTab('post'); window.scrollTo({ top: 0 });
    loadFocusPost(id);
  }
  // Opening a shared link (…?post=<id>) shows that post once signed in.
  useEffect(() => {
    if (!userId) return;
    const id = new URLSearchParams(window.location.search).get('post');
    if (!id) return;
    window.history.replaceState(null, '', window.location.pathname);
    openPost(id);
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Message text with clickable links; links to a CampConnect post open it here.
  function renderMessageBody(body) {
    return body.split(/(https?:\/\/[^\s]+)/g).map((part, i) => {
      if (i % 2 === 0) return part;
      const sharedId = postIdFromLink(part);
      if (sharedId) return <button key={i} type="button" className="shared-post-link" onClick={() => openPost(sharedId)}><Share2 size={14}/> {t('viewSharedPost')}</button>;
      return <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a>;
    });
  }
  function openProfile(id) {
    if (!id) return;
    setViewProfileId(id); setEditing(false); setTab('profile');
    window.scrollTo({ top: 0 });
  }
  function openConversation(p) {
    messageRequest.current += 1; setMessages([]); setSelectedProfile(p); selectRecipient(p.id); setTab('messages');
  }
  // Phone/browser Back button: navigation is React state, so push one
  // history entry per page change and restore it on popstate. Without this
  // Back had nowhere to go (it left the app or did nothing).
  const navSnapshot = makeNavSnapshot({ tab, viewProfileId, focusPostId: focusPost.id, activeGroup, groupView, recipient });
  const navKey = navSnapshotKey(navSnapshot);
  const navStateRef = useRef({ key: '', restoring: false });
  const navRestoreRef = useRef(() => {});
  navRestoreRef.current = (state) => {
    const snap = parseNavSnapshot(state);
    if (!snap) return;
    if (navSnapshotKey(snap) !== navKey) navStateRef.current.restoring = true;
    setTab(snap.tab);
    setViewProfileId(snap.viewProfileId);
    setActiveGroup(snap.activeGroup);
    setGroupView(snap.groupView);
    if (snap.recipient !== recipient) {
      setSelectedProfile(profiles.find(person => person.id === snap.recipient) || null);
      selectRecipient(snap.recipient);
    }
    if (snap.tab === 'post' && snap.focusPostId && snap.focusPostId !== focusPost.id) {
      setFocusPost({ id: snap.focusPostId, post: null, loading: true });
      loadFocusPost(snap.focusPostId);
    }
    window.scrollTo({ top: 0 });
  };
  useEffect(() => {
    const onPopState = (event) => navRestoreRef.current(event.state);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  useEffect(() => {
    if (!navStateRef.current.key) {
      // First page: tag the current entry so Back can return to it.
      navStateRef.current.key = navKey;
      window.history.replaceState(navSnapshot, '', window.location.href);
      return;
    }
    if (navKey === navStateRef.current.key) return;
    navStateRef.current.key = navKey;
    if (navStateRef.current.restoring) { navStateRef.current.restoring = false; return; }
    window.history.pushState(navSnapshot, '', window.location.href);
  }, [navKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleFollow = id => mutate('follow', () => (followingIds.has(id)
    ? supabase.from('follows').delete().eq('follower_id', userId).eq('following_id', id)
    : supabase.from('follows').insert({ follower_id: userId, following_id: id })), () => {
    // Notifications depend on who I follow, so refresh them now. Reset the sound baseline
    // first: someone's older posts appearing after I follow them aren't "new" activity.
    known.current = null;
    loadNotifications();
  });
  function startEdit() {
    const p = profileView.data || {};
    setForm(Object.fromEntries(Object.keys(EMPTY_FORM).map(k => [k, p[k] == null ? '' : String(p[k])])));
    setEditing(true);
  }
  const setField = key => e => setForm(prev => ({ ...prev, [key]: e.target.value }));
  async function togglePush() {
    setPushError(''); setBusy('push');
    try { setPushStatus(pushStatus === 'on' ? await disablePush(supabase) : await enablePush(supabase, lang)); }
    catch { setPushError(t('pushError')); setPushStatus(await pushState().catch(() => 'off')); }
    finally { setBusy(''); }
  }

  async function saveProfile(e) {
    e.preventDefault(); setError('');
    if (!form.display_name.trim()) { setError(t('errSignupFields')); return; }
    const orNull = v => (v.trim() ? v.trim() : null);
    setBusy('profile');
    // The username isn't sent: it always follows the school email (0018_username_from_email.sql).
    const { error: err } = await supabase.from('profiles').update({
      display_name: form.display_name.trim(),
      school: form.school || null, course: orNull(form.course), year: form.year ? Number(form.year) : null,
      gender: form.gender || null, birthday: form.birthday || null, hometown: orNull(form.hometown), bio: orNull(form.bio),
    }).eq('id', userId);
    setBusy('');
    if (err) {
      if (err.code === '23505') setError(t('errHandleTaken'));
      else if (err.code === 'PGRST204' || err.code === '42703') setError(t('errProfileColumns'));
      else setError(err.message);
      return;
    }
    setEditing(false); setFlash(t('profileSaved'));
    await Promise.all([loadProfile(userId), loadCommunity()]);
  }
  const closePasswordForm = () => { setChangingPassword(false); setPasswordForm({ current: '', next: '', confirm: '' }); };
  // After the account password changes, make the chat backup open with the new one.
  // This works while the browser holds the recovery code; otherwise the code restores chats.
  async function syncChatBackup(password) {
    signInPasswordRef.current = password;
    try {
      const identity = await ensureChatIdentity(supabase, userId, password);
      const status = identity.fingerprint ? await passwordBackupStatus(supabase, userId, identity.fingerprint) : 'unknown';
      if (communityUser.current !== userId) return;
      setChatIdentity(identity); setPwBackup(status);
    } catch { /* chat stays as it was */ }
  }
  // Signing out removes the chat key and recovery code from this browser, so warn
  // first if that could be the only copy.
  async function signOut() {
    const finish = async () => {
      await disablePush(supabase).catch(() => {}); // stop this device getting the next person's notifications
      const { error: err } = await supabase.auth.signOut();
      if (err) { setError(err.message); return; }
      signInPasswordRef.current = '';
      await clearLocalChatIdentity(userId).catch(() => {});
    };
    if (await hasUnsavedRecoveryCode(userId).catch(() => false)) askConfirm(t('confirmSignOutNoBackup'), t('signOut'), finish);
    else await finish();
  }
  async function changePassword(e) {
    e.preventDefault(); setError('');
    const { current, next, confirm } = passwordForm;
    if (next !== confirm) { setError(t('errPasswordMismatch')); return; }
    setBusy('password');
    try {
      // Check the current password first, so an unattended signed-in device can't be used to take over the account.
      const check = await supabase.auth.signInWithPassword({ email: session.user.email, password: current });
      if (check.error) { setError(t('errWrongPassword')); return; }
      const { error: err } = await supabase.auth.updateUser({ password: next });
      if (err) { setError(err.message || t('errAction')); return; }
      signInPasswordRef.current = next;
      // Keep the chat password backup in step with the account password:
      // unlock it with the old password and re-wrap it with the new one.
      // (An email reset link cannot do this — it never sees the old
      // password — so after a reset the recovery code stays the way back in,
      // and the backup refreshes at the next code restore / sign-in.)
      if (chatIdentityRef.current?.publicKey && pwBackup === 'current') {
        await rewrapPasswordBackup(supabase, userId, chatIdentityRef.current.publicKey, current, next)
          .catch(() => false);
      }
      await syncChatBackup(next);
      closePasswordForm(); setFlash(t('passwordChanged'));
    } finally { setBusy(''); }
  }
  // A person's avatar + name, clickable to open their profile.
  const linkProps = id => ({ onOpen: () => openProfile(id), title: t('viewProfile') });
  // Used by post cards and by the group thread, which draws its own bubbles.
  function renderPostEditForm() {
    // Members can't see posts from before they joined, so a post can't move into
    // a group its author joined later (0027_edit_privacy_and_blocks.sql).
    const editGroupChoices = groups.filter(group => group.id === editingPost.groupId || groupMembers.some(member =>
      member.group_id === group.id && member.user_id === userId && Date.parse(member.joined_at) <= Date.parse(editingPost.createdAt)));
    return <form className="post-edit" onSubmit={saveEditPost}>
      <textarea aria-label={t('editPost')} value={editingPost.body} maxLength={MAX_POST} rows={3} onChange={e => setEditingPost(prev => ({ ...prev, body: e.target.value }))}/>
      <div className="audience-inline">
        <select aria-label={t('postAudience')} value={editingPost.audience} disabled={busy !== ''} onChange={e => {
          const audience = e.target.value;
          setEditingPost(prev => {
            if (audience === 'school') return { ...prev, audience };
            dropPreviews(prev.added);
            return { ...prev, audience, keep: [], added: [] };
          });
          setEditAudienceQuery('');
        }}>
          <option value="school">{t('audienceSchool')}</option>
          <option value="selected">{t('audienceSelected')}</option>
          <option value="group">{t('audienceGroup')}</option>
        </select>
        {editingPost.audience === 'selected' && <div className="audience-detail">
          <input aria-label={t('chooseStudents')} value={editAudienceQuery} disabled={busy !== ''} onChange={e => setEditAudienceQuery(e.target.value)} placeholder={t('chooseStudents')}/>
          {editingPost.recipients.length > 0 && <div className="selected-chips">{editingPost.recipients.map(person => <button type="button" key={person.id} className="tag" disabled={busy !== ''} onClick={() => setEditingPost(prev => ({ ...prev, recipients: prev.recipients.filter(recipient => recipient.id !== person.id) }))} aria-label={t('removeRecipient', { name: display(person) })}><Name profile={person}/> ×</button>)}</div>}
          {editAudienceQuery.trim() && <div className="audience-results">{editAudienceMatches.filter(person => !editingPost.recipients.some(recipient => recipient.id === person.id)).map(person => <button type="button" key={person.id} onClick={() => { setEditingPost(prev => ({ ...prev, recipients: [...prev.recipients, person] })); setEditAudienceQuery(''); }}><Avatar profile={person}/><span><Name profile={person}/> <small translate="no">@{person.handle}</small></span></button>)}</div>}
        </div>}
        {editingPost.audience === 'group' && <select aria-label={t('chooseGroup')} value={editingPost.groupId} disabled={busy !== ''} onChange={e => setEditingPost(prev => ({ ...prev, groupId: e.target.value }))}><option value="">{t('chooseGroup')}</option>{editGroupChoices.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select>}
        {editingPost.audience !== 'school' && <small className="muted">{t('restrictedTextOnly')}</small>}
      </div>
      {(editingPost.keep.length + editingPost.added.length) > 0 && <div className="image-previews">
        {editingPost.keep.map(p => <div className="image-preview" key={p}><img src={publicUrl(POST_IMAGE_BUCKET, p)} alt=""/><button type="button" className="preview-remove" aria-label={t('removeImage')} title={t('removeImage')} onClick={() => setEditingPost(prev => ({ ...prev, keep: prev.keep.filter(k => k !== p) }))}><X size={15}/></button></div>)}
        {editingPost.added.map((item, i) => <div className="image-preview" key={item.preview}><img src={item.preview} alt=""/><button type="button" className="preview-remove" aria-label={t('removeImage')} title={t('removeImage')} onClick={() => setEditingPost(prev => { dropPreviews([item]); return { ...prev, added: prev.added.filter((_, j) => j !== i) }; })}><X size={15}/></button></div>)}
      </div>}
      <div className="composer-footer"><div className="composer-tools">
        {editingPost.audience === 'school' && <button type="button" className="icon-button" disabled={busy !== '' || editingPost.keep.length + editingPost.added.length >= MAX_IMAGES} onClick={() => editImageInput.current?.click()} aria-label={t('addImage')} title={t('addImage')}><ImagePlus size={20}/></button>}
        <input ref={editImageInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden onChange={e => pickImages(e, editingPost.keep.length + editingPost.added.length, items => setEditingPost(prev => ({ ...prev, added: [...prev.added, ...items] })))}/>
        <small>{editingPost.body.length}/{MAX_POST}</small>
      </div><div className="form-actions-inline"><button type="button" className="secondary" disabled={busy !== ''} onClick={cancelEditPost}>{t('cancel')}</button><button className="primary" disabled={busy !== '' || (!editingPost.body.trim() && !editingPost.keep.length && !editingPost.added.length)}>{busy === 'edit' ? t('saving') : t('saveProfile')}</button></div></div>
    </form>;
  }
  function renderPost(post) {
    const author = profileMap.get(post.author_id);
    const count = counts.find(c => c.post_id === post.id);
    const liked = likes.some(l => l.post_id === post.id);
    const saved = savedPostIds.includes(post.id);
    const postComments = commentsByPost[post.id] || [];
    const images = postImagePaths(post);
    const editing = editingPost?.id === post.id;
    return <article className="post panel" key={post.id} id={`post-${post.id}`}>
      <div className="post-top"><PersonLink {...linkProps(post.author_id)} className="post-person"><Avatar profile={author}/><span className="post-author"><strong><Name profile={author}/></strong><small translate="no">@{author?.handle || 'member'} - {when(post.created_at)}{post.edited_at && ` · ${t('edited')}`}</small></span></PersonLink>
        {post.author_id === userId && !editing && <div className="post-menu">
          <button className="icon-button" aria-label={t('postOptions')} title={t('postOptions')} aria-haspopup="menu" aria-expanded={menuPost === post.id} disabled={busy !== ''} onClick={e => { e.stopPropagation(); setMenuPost(menuPost === post.id ? '' : post.id); }}><MoreHorizontal size={19}/></button>
          {menuPost === post.id && <div className="menu panel" role="menu">
            <button role="menuitem" onClick={() => startEditPost(post)}><Pencil size={16}/> {t('editPost')}</button>
            <button role="menuitem" className="danger-text" onClick={() => { setMenuPost(''); askConfirm(t('confirmDelete'), t('deletePost'), () => deletePost(post)); }}><Trash2 size={16}/> {t('deletePost')}</button>
          </div>}
        </div>}
        {post.author_id !== userId && <div className="post-menu">
          <button className="icon-button" aria-label={t('reportPost')} title={t('reportPost')} onClick={() => setReportTarget({ type: 'post', id: post.id })}><Flag size={16}/></button>
        </div>}
      </div>
      <div className="post-audience"><span className="tag">{post.audience === 'group' ? t('audienceGroupNamed', { name: groups.find(group => group.id === post.group_id)?.name || t('audienceGroup') }) : post.audience === 'selected' ? t('audienceSelected') : t('audienceSchool')}</span></div>
      {editing ? renderPostEditForm() : <>
        {post.quoted_body && <div className="quote-block"><small><Name profile={profileMap.get(post.quoted_author_id)}/></small><p>{snip(post.quoted_body, 140)}</p></div>}
        {post.body && <TranslatableText text={post.body} t={t} lang={lang} className="post-body"/>}
        {images.length > 0 && <div className={`post-images count-${Math.min(images.length, 4)}`}>{images.slice(0, 4).map((p, i) => <button type="button" key={p} className="post-image-cell" onClick={() => setLightbox({ paths: images, index: i, post })} aria-label={t('openImage', { i: i + 1, n: images.length })}><img src={publicUrl(POST_IMAGE_BUCKET, p)} alt={t('postImageAlt')} loading="lazy"/></button>)}</div>}
      </>}
      <div className="post-actions"><span className="like-wrap"><button className={liked ? 'active' : ''} disabled={busy !== ''} aria-label={liked ? t('unlikePost') : t('likePost')} onClick={() => mutate('like', () => liked ? supabase.from('likes').delete().eq('post_id', post.id).eq('user_id', userId) : supabase.from('likes').insert({ post_id: post.id, user_id: userId }))}><Heart size={18} fill={liked ? 'currentColor' : 'none'}/></button><button type="button" className="like-count" disabled={!(count?.like_count > 0)} aria-label={t('likedBy')} title={t('likedBy')} onClick={() => openLikers(post)}>{count?.like_count ?? 0}</button></span><button aria-expanded={!!openComments[post.id]} onClick={() => { if (!openComments[post.id]) loadComments(post.id); setOpenComments(prev => ({ ...prev, [post.id]: !prev[post.id] })); }}><MessageCircle size={18}/>{count?.comment_count ?? 0}</button><button className={saved ? 'active' : ''} disabled={busy !== ''} aria-label={saved ? t('unsavePost') : t('savePost')} title={saved ? t('unsavePost') : t('savePost')} onClick={() => toggleSavedPost(post)}><Bookmark size={18} fill={saved ? 'currentColor' : 'none'}/></button>
        <div className="share-wrap"><button aria-label={t('share')} title={t('share')} aria-haspopup="menu" aria-expanded={menuPost === `share:${post.id}`} onClick={e => { e.stopPropagation(); setMenuPost(menuPost === `share:${post.id}` ? '' : `share:${post.id}`); }}><Share2 size={18}/> {t('share')}</button>
          {menuPost === `share:${post.id}` && <div className="menu panel share-menu" role="menu">
            {post.audience === 'school' && <button role="menuitem" onClick={() => { setMenuPost(''); setShareCaption(''); setShareToFeedTarget(post); }}><Share2 size={16}/> {t('shareToProfile')}</button>}
            <button role="menuitem" onClick={() => copyPostLink(post)}><Link size={16}/> {t('copyLink')}</button>
            <button role="menuitem" onClick={() => { setMenuPost(''); setShareTarget(post); }}><Send size={16}/> {t('sendInMessage')}</button>
            {typeof navigator.share === 'function' && <button role="menuitem" onClick={() => nativeShare(post)}><Share2 size={16}/> {t('shareVia')}</button>}
          </div>}
        </div>
      </div>
      {openComments[post.id] && <div className="comments">
        <h3>{t('comments')}</h3>
        {loadingComments[post.id] && <p className="muted">{t('loadingComments')}</p>}
        {!loadingComments[post.id] && postComments.length === 0 && <p className="muted">{t('noComments')}</p>}
        {postComments.map(c => {
          const isEditing = editingComment?.id === c.id;
          const pickerKey = isEditing ? `edit:${c.id}` : post.id;
          const selectedSticker = isEditing ? editingComment.stickerId : '';
          return <div className="comment" key={c.id}>
            <PersonLink {...linkProps(c.author_id)}><Avatar profile={profileMap.get(c.author_id)}/></PersonLink>
            <div className="comment-content">
              <PersonLink {...linkProps(c.author_id)}><strong><Name profile={profileMap.get(c.author_id)}/></strong></PersonLink>
              <small> - {when(c.created_at)}</small>
              {c.author_id === userId && !isEditing && <span className="comment-own-actions">
                <button type="button" className="icon-button" disabled={busy !== ''} aria-label={t('editComment')} title={t('editComment')} onClick={() => startEditComment(c, post.id, post.audience)}><Pencil size={14}/></button>
                <button type="button" className="icon-button danger-text" disabled={busy !== ''} aria-label={t('deleteComment')} title={t('deleteComment')} onClick={() => askConfirm(t('confirmDeleteComment'), t('deleteComment'), () => deleteComment(c, post.id))}><Trash2 size={14}/></button>
              </span>}
              {c.author_id !== userId && <button type="button" className="icon-button report-comment" aria-label={t('reportComment')} title={t('reportComment')} onClick={() => setReportTarget({ type: 'comment', id: c.id })}><Flag size={13}/></button>}
              {!isEditing && <button type="button" className="icon-button" disabled={busy !== ''} aria-label={t('reply')} title={t('reply')} onClick={() => setCommentQuote(prev => ({ ...prev, [post.id]: c }))}><Reply size={14}/></button>}
              {isEditing ? <form className="comment-edit-form" onSubmit={saveComment}>
                <input aria-label={t('writeComment')} maxLength={MAX_COMMENT} placeholder={t('writeComment')} value={editingComment.body} onChange={e => setEditingComment(prev => ({ ...prev, body: e.target.value }))}/>
                {(editingComment.image?.preview || editingComment.imagePath || editingComment.stickerId) && <div className="comment-attachment-preview">
                  {(editingComment.image?.preview || editingComment.imagePath) && <div className="comment-image-preview"><img src={editingComment.image?.preview || publicUrl(POST_IMAGE_BUCKET, editingComment.imagePath)} alt={t('commentImageAlt')}/><button type="button" className="preview-remove" disabled={busy !== ''} aria-label={t('removeImage')} title={t('removeImage')} onClick={() => removeCommentImage(post.id)}><X size={14}/></button></div>}
                  {editingComment.stickerId && <span className="comment-sticker">{COMMENT_STICKERS.find(item => item.id === editingComment.stickerId)?.emoji}</span>}
                </div>}
                <div className="comment-edit-actions">
                  <button type="button" className="icon-button" disabled={busy !== '' || post.audience !== 'school'} aria-label={t('addImage')} title={t('addImage')} onClick={() => commentImageInputs.current[post.id]?.click()}><ImagePlus size={17}/></button>
                  <button type="button" className="icon-button" disabled={busy !== ''} aria-label={t('addSticker')} title={t('addSticker')} aria-expanded={stickerPickerPost === pickerKey} onClick={() => setStickerPickerPost(stickerPickerPost === pickerKey ? '' : pickerKey)}><Sparkles size={17}/></button>
                  <button type="button" className="secondary" disabled={busy !== ''} onClick={cancelEditComment}>{t('cancel')}</button>
                  <button className="primary" disabled={busy !== '' || (!editingComment.body.trim() && !editingComment.image && !editingComment.imagePath && !editingComment.stickerId)}>{busy === 'comment-edit' ? t('saving') : t('saveComment')}</button>
                </div>
                {stickerPickerPost === pickerKey && <div className="comment-sticker-picker" role="group" aria-label={t('addSticker')}>{COMMENT_STICKERS.map(sticker => <button key={sticker.id} type="button" className={selectedSticker === sticker.id ? 'selected' : ''} disabled={busy !== ''} aria-label={`${t('addSticker')} ${sticker.emoji}`} title={sticker.emoji} onClick={() => chooseCommentSticker(post.id, sticker.id)}>{sticker.emoji}</button>)}</div>}
              </form> : <>
                {c.quoted_comment_id && (() => { const quoted = postComments.find(q => q.id === c.quoted_comment_id); return <div className="quote-block">{quoted ? <><small><Name profile={profileMap.get(quoted.author_id)}/></small><p>{snip(quoted.body || '', 140) || t('quotedMessageUnavailable')}</p></> : <p>{t('quotedMessageUnavailable')}</p>}</div>; })()}
                {c.body && <TranslatableText text={c.body} t={t} lang={lang}/>}
                {c.image_path && <img className="comment-image" src={publicUrl(POST_IMAGE_BUCKET, c.image_path)} alt={t('commentImageAlt')} loading="lazy"/>}
                {c.sticker_id && <div className="comment-sticker">{COMMENT_STICKERS.find(item => item.id === c.sticker_id)?.emoji}</div>}
              </>}
              {!isEditing && commentLikesReady && <button type="button" className={`comment-like ${commentLikeState.mine.includes(c.id) ? 'active' : ''}`} aria-label={commentLikeState.mine.includes(c.id) ? t('unlikeComment') : t('likeComment')} title={commentLikeState.mine.includes(c.id) ? t('unlikeComment') : t('likeComment')} onClick={() => toggleCommentLike(c)}><Heart size={14} fill={commentLikeState.mine.includes(c.id) ? 'currentColor' : 'none'}/>{commentLikeState.counts[c.id] > 0 && <span>{commentLikeState.counts[c.id]}</span>}</button>}
            </div>
          </div>;
        })}
        <input ref={el => { commentImageInputs.current[post.id] = el; }} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e => chooseCommentImage(e, post.id, post.audience)}/>
        {(commentMedia[post.id]?.image?.preview || commentMedia[post.id]?.stickerId) && <div className="comment-attachment-preview">
          {commentMedia[post.id]?.image?.preview && <div className="comment-image-preview"><img src={commentMedia[post.id].image.preview} alt={t('commentImageAlt')}/><button type="button" className="preview-remove" disabled={busy !== ''} aria-label={t('removeImage')} title={t('removeImage')} onClick={() => removeCommentImage(post.id)}><X size={14}/></button></div>}
          {commentMedia[post.id]?.stickerId && <span className="comment-sticker">{COMMENT_STICKERS.find(item => item.id === commentMedia[post.id].stickerId)?.emoji}</span>}
        </div>}
        {stickerPickerPost === post.id && <div className="comment-sticker-picker" role="group" aria-label={t('addSticker')}>{COMMENT_STICKERS.map(sticker => <button key={sticker.id} type="button" className={commentMedia[post.id]?.stickerId === sticker.id ? 'selected' : ''} disabled={busy !== ''} aria-label={`${t('addSticker')} ${sticker.emoji}`} title={sticker.emoji} onClick={() => chooseCommentSticker(post.id, sticker.id)}>{sticker.emoji}</button>)}</div>}
        {commentQuote[post.id] && <div className="quote-banner"><Reply size={14}/><span className="quote-banner-text"><strong><Name profile={profileMap.get(commentQuote[post.id].author_id)}/></strong> {snip(commentQuote[post.id].body || '', 80)}</span><button type="button" className="icon-button" disabled={busy !== ''} aria-label={t('cancel')} title={t('cancel')} onClick={() => setCommentQuote(prev => ({ ...prev, [post.id]: null }))}><X size={14}/></button></div>}
        <form onSubmit={e => addComment(e, post.id, post.audience)} className="comment-form">
          <input aria-label={t('writeComment')} maxLength={MAX_COMMENT} placeholder={t('writeComment')} value={commentText[post.id] || ''} onChange={e => setCommentText(prev => ({ ...prev, [post.id]: e.target.value }))}/>
          <button type="button" className="icon-button" disabled={busy !== '' || post.audience !== 'school'} aria-label={t('addImage')} title={t('addImage')} onClick={() => commentImageInputs.current[post.id]?.click()}><ImagePlus size={18}/></button>
          <button type="button" className="icon-button" disabled={busy !== ''} aria-label={t('addSticker')} title={t('addSticker')} aria-expanded={stickerPickerPost === post.id} onClick={() => setStickerPickerPost(stickerPickerPost === post.id ? '' : post.id)}><Sparkles size={18}/></button>
          <button className="primary" disabled={busy !== '' || (!commentText[post.id]?.trim() && !commentMedia[post.id]?.image && !commentMedia[post.id]?.stickerId)} aria-label={t('sendComment')}><Send size={16}/></button>
        </form>
      </div>}
    </article>;
  }
  function renderProfile() {
    const { data: p, loading: profileLoading } = profileView;
    if (profileView.id !== viewProfileId || (profileLoading && !p)) return <div className="empty panel">{t('loadingProfile')}</div>;
    if (!p) return <div className="empty panel">{t('profileNotFound')}</div>;
    const isMe = p.id === userId;
    const facts = [
      [GraduationCap, t('school'), p.school && t(p.school === 'gaigo' ? 'schoolGaigo' : 'schoolItcollege')],
      [BookOpen, t('course'), p.course],
      [Calendar, t('year'), p.year && t('yearValue', { n: p.year })],
      [User, t('gender'), p.gender && p.gender !== 'private' && t({ male: 'genderMale', female: 'genderFemale', other: 'genderOther' }[p.gender])],
      [Cake, t('birthday'), p.birthday && birthdayText(p.birthday, lang)],
      [MapPin, t('hometown'), p.hometown],
    ].filter(([, , value]) => value);
    return <div className="profile-page">
      {isMe && <input ref={avatarInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={changeAvatar}/>}
      <section className="profile-card panel">
        <div className="profile-cover"/>
        <div className="profile-head">
          <div className={`avatar-wrap ${busy === 'photo' ? 'uploading' : ''}`}>
            <Avatar profile={p} large/>
            {isMe && <button type="button" className="avatar-edit" disabled={busy !== ''} onClick={() => avatarInput.current?.click()} aria-label={p.avatar_path ? t('changePhoto') : t('addPhoto')} title={p.avatar_path ? t('changePhoto') : t('addPhoto')}><Camera size={16}/></button>}
          </div>
          <div className="profile-actions">
            {isMe
              ? <>{!editing && <button className="secondary" onClick={startEdit}><Pencil size={16}/> {t('editProfile')}</button>}{!changingPassword && <button className="secondary" onClick={() => setChangingPassword(true)}><KeyRound size={16}/> {t('changePassword')}</button>}<button className="secondary" onClick={signOut}><LogOut size={16}/> {t('signOut')}</button></>
              : <><button className={followingIds.has(p.id) ? 'secondary' : 'primary'} disabled={busy !== ''} onClick={() => toggleFollow(p.id)}>{followingIds.has(p.id) ? <UserCheck size={16}/> : <UserPlus size={16}/>} {followingIds.has(p.id) ? t('following') : t('follow')}</button><button className="secondary" onClick={() => openConversation(p)}><Mail size={16}/> {t('message')}</button><button className="secondary block-button" disabled={busy !== ''} onClick={() => toggleBlock(p.id)}><Ban size={16}/> {blockedIds.includes(p.id) ? t('unblock') : t('block')}</button></>}
          </div>
        </div>
        <h2 className="profile-name"><Name profile={p}/></h2>
        <p className="profile-handle"><span translate="no">@{p.handle}</span>{!isMe && followerIds.has(p.id) && <span className="tag">{t('followsYou')}</span>}</p>
        {p.bio && <p className="profile-bio">{p.bio}</p>}
        {facts.length > 0 && <ul className="profile-facts">{facts.map(([Icon, label, value]) => <li key={label}><Icon size={16} aria-hidden="true"/><span className="fact-label">{label}</span><span>{value}</span></li>)}</ul>}
        <p className="profile-joined"><Calendar size={14} aria-hidden="true"/> {t('joined')} {new Date(p.created_at).toLocaleDateString(localeFor(lang), { year: 'numeric', month: 'long' })}</p>
        <div className="profile-stats"><span><strong>{profileView.posts.length}</strong> {t('postsCount')}</span><span><strong>{profileView.followers}</strong> {t('followers')}</span><span><strong>{profileView.following}</strong> {t('followingCount')}</span></div>
      </section>
      {isMe && editing && <form className="profile-form panel" onSubmit={saveProfile}>
        <h2>{t('editProfile')}</h2>
        <div className="photo-row"><Avatar profile={p}/><button type="button" className="secondary" disabled={busy !== ''} onClick={() => avatarInput.current?.click()}><Camera size={16}/> {busy === 'photo' ? t('uploading') : p.avatar_path ? t('changePhoto') : t('addPhoto')}</button>{p.avatar_path && <button type="button" className="text-button danger-text" disabled={busy !== ''} onClick={() => askConfirm(t('confirmRemovePhoto'), t('removePhoto'), removeAvatar)}>{t('removePhoto')}</button>}</div>
        <div className="form-grid">
          <label>{t('displayName')}<input required maxLength={60} value={form.display_name} onChange={setField('display_name')}/></label>
          <label>{t('username')}<input value={`@${form.handle}`} readOnly aria-readonly="true" className="read-only"/><small>{t('usernameLocked')}</small></label>
          <label>{t('school')}<select value={form.school} onChange={setField('school')}><option value="">{t('chooseOne')}</option><option value="gaigo">{t('schoolGaigo')}</option><option value="itcollege">{t('schoolItcollege')}</option></select></label>
          <label>{t('course')}<input maxLength={80} value={form.course} onChange={setField('course')} placeholder={t('coursePlaceholder')}/></label>
          <label>{t('year')}<select value={form.year} onChange={setField('year')}><option value="">{t('chooseOne')}</option>{[1, 2, 3].map(n => <option key={n} value={n}>{t('yearValue', { n })}</option>)}</select></label>
          <label>{t('gender')}<select value={form.gender} onChange={setField('gender')}><option value="">{t('chooseOne')}</option><option value="male">{t('genderMale')}</option><option value="female">{t('genderFemale')}</option><option value="other">{t('genderOther')}</option><option value="private">{t('genderPrivate')}</option></select></label>
          <label>{t('birthday')}<input type="date" min="1900-01-01" max={new Date().toISOString().slice(0, 10)} value={form.birthday} onChange={setField('birthday')}/><small>{t('birthdayNote')}</small></label>
          <label>{t('hometown')}<input maxLength={80} value={form.hometown} onChange={setField('hometown')} placeholder={t('hometownPlaceholder')}/></label>
          <label className="full">{t('aboutMe')}<textarea rows={3} maxLength={300} value={form.bio} onChange={setField('bio')} placeholder={t('bioPlaceholder')}/><small>{form.bio.length}/300</small></label>
        </div>
        <div className="form-actions"><button type="button" className="secondary" onClick={() => setEditing(false)}>{t('cancel')}</button><button className="primary" disabled={busy !== ''}>{busy === 'profile' ? t('saving') : t('saveProfile')}</button></div>
      </form>}
      {isMe && changingPassword && <form className="profile-form panel" onSubmit={changePassword}>
        <h2>{t('changePassword')}</h2>
        <div className="form-grid">
          <label className="full">{t('currentPassword')}<input required type="password" autoComplete="current-password" value={passwordForm.current} onChange={e => setPasswordForm(prev => ({ ...prev, current: e.target.value }))}/></label>
          <label>{t('newPassword')}<input required type="password" minLength={6} autoComplete="new-password" value={passwordForm.next} onChange={e => setPasswordForm(prev => ({ ...prev, next: e.target.value }))}/></label>
          <label>{t('confirmPassword')}<input required type="password" minLength={6} autoComplete="new-password" value={passwordForm.confirm} onChange={e => setPasswordForm(prev => ({ ...prev, confirm: e.target.value }))}/></label>
        </div>
        <div className="form-actions"><button type="button" className="secondary" onClick={closePasswordForm}>{t('cancel')}</button><button className="primary" disabled={busy !== ''}>{busy === 'password' ? t('saving') : t('savePassword')}</button></div>
      </form>}
      {isMe && <section className="profile-form panel">
        <h2><Bell size={18}/> {t('pushTitle')}</h2>
        <p className="muted">{t('pushNote')}</p>
        {pushStatus === 'unsupported' ? <p className="muted">{needsHomeScreen() ? t('pushIosHint') : t('pushUnsupported')}</p>
          : pushStatus === 'blocked' ? <p className="muted">{t('pushBlocked')}</p>
          : <div className="form-actions">{pushStatus === 'on' && <span className="muted">{t('pushOn')}</span>}<button type="button" className={pushStatus === 'on' ? 'secondary' : 'primary'} disabled={busy !== ''} onClick={togglePush}>{busy === 'push' ? t('pleaseWait') : pushStatus === 'on' ? t('pushDisable') : t('pushEnable')}</button></div>}
        {pushError && <p className="error-text" role="alert">{pushError}</p>}
      </section>}
      {isMe && chatIdentity?.status === 'ready' && <section className="profile-form panel">
        <h2>{t('recoveryCode')}</h2>
        <p className="muted">{t('recoveryCodeProfileNote')}</p>
        {!revealOpen && <button type="button" className="secondary" onClick={() => { setRevealOpen(true); setRevealError(''); }}><KeyRound size={16}/> {t('showRecoveryCode')}</button>}
        {revealOpen && !revealedCode && <form className="stack-form" onSubmit={showRecoveryCode}>
          <label>{t('password')}<input required type="password" autoComplete="current-password" value={revealPassword} onChange={e => setRevealPassword(e.target.value)}/></label>
          {revealError && <p className="error-text" role="alert">{revealError}</p>}
          <div className="form-actions"><button type="button" className="secondary" onClick={() => { setRevealOpen(false); setRevealPassword(''); setRevealError(''); setRevealNeedsCode(false); }}>{t('cancel')}</button><button className="primary" disabled={busy !== ''}>{busy === 'reveal-code' ? t('pleaseWait') : t('showRecoveryCode')}</button></div>
        </form>}
        {revealOpen && revealNeedsCode && !revealedCode && <form className="stack-form" onSubmit={saveAndShowRecoveryCode}>
          <label>{t('recoveryCode')}<input required value={revealCodeInput} onChange={e => setRevealCodeInput(e.target.value)} autoComplete="off"/></label>
          <div className="form-actions"><button className="primary" disabled={busy !== ''}>{busy === 'reveal-code-save' ? t('pleaseWait') : t('saveAndShowCode')}</button></div>
        </form>}
        {revealedCode && <div className="notranslate" translate="no">
          <p><code>{revealedCode}</code></p>
          <p className="muted">{t('saveRecoveryNote')}</p>
          <div className="form-actions"><button type="button" className="secondary" onClick={copyRevealedCode}>{codeCopied ? t('codeCopied') : t('copyCode')}</button><button type="button" className="secondary" onClick={() => { setRevealedCode(''); setRevealOpen(false); setRevealPassword(''); setCodeCopied(false); }}>{t('hideRecoveryCode')}</button></div>
        </div>}
      </section>}
      <div className="section-heading"><h2>{t('postsCount')}</h2></div>
      {profileView.posts.length === 0 && <div className="empty panel">{t('noProfilePosts')}</div>}
      {profileView.posts.map(renderPost)}
    </div>;
  }
  const navTitles = { feed: t('navFeed'), notifications: t('navNotifications'), people: t('navPeople'), groups: t('navGroups'), messages: t('navMessages'), saved: t('navSaved'), profile: t('navProfile'), post: t('postTitle') };
  const visibleSavedPostIds = savedCollectionFilter === 'all'
    ? savedPostIds
    : savedCollectionFilter === 'uncategorized'
      ? savedPostIds.filter(id => !savedPostCollections[id])
      : savedPostIds.filter(id => savedPostCollections[id] === savedCollectionFilter);
  const currentGroup = groups.find(group => group.id === activeGroup) || groups[0];
  const currentGroupId = currentGroup?.id || '';
  // Switching groups abandons a half-written board quote-reply.
  useEffect(() => { setBoardReply(null); }, [currentGroupId]);
  const groupPosts = groupHistory.id === currentGroupId ? groupHistory.posts : [];
  const lastGroupPost = groupId => groupPreviews[groupId];
  const sortedGroups = [...groups].sort((a, b) => new Date(lastGroupPost(b.id)?.created_at || b.created_at) - new Date(lastGroupPost(a.id)?.created_at || a.created_at));
  async function fetchGroupHistory(groupId, older = false, request = ++groupHistoryRequest.current) {
    const previous = groupHistory.id === groupId ? groupHistory : { posts: [], authors: [] };
    setGroupHistory(history => history.id === groupId ? { ...history, loading: true } : { id: groupId, posts: [], authors: [], hasMore: false, loading: true });
    const pageSize = older ? 50 : Math.min(999, Math.max(50, previous.posts.length));
    let query = supabase.from('posts').select('*').eq('audience', 'group').eq('group_id', groupId)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(pageSize + 1);
    if (older && previous.posts.length) {
      const first = previous.posts[0];
      query = query.or(`created_at.lt.${first.created_at},and(created_at.eq.${first.created_at},id.lt.${first.id})`);
    }
    try {
      const { data, error: historyError } = await query;
      if (historyError) throw historyError;
      const page = (data || []).slice(0, pageSize);
      const authorIds = [...new Set(page.map(post => post.author_id))];
      const authors = authorIds.length ? await supabase.from('profiles').select('*').in('id', authorIds) : { data: [] };
      if (authors.error) throw authors.error;
      if (request !== groupHistoryRequest.current) return;
      if (older && threadRef.current) historyScroll.current = { height: threadRef.current.scrollHeight, top: threadRef.current.scrollTop };
      refreshReactions('grp', page.map(post => post.id));
      setGroupHistory(history => {
        const retained = older && history.id === groupId ? history : { posts: [], authors: [] };
        const merged = new Map([...retained.posts, ...page].map(post => [post.id, post]));
        return { id: groupId, posts: [...merged.values()].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
          authors: [...new Map([...retained.authors, ...(authors.data || [])].map(person => [person.id, person])).values()],
          hasMore: (data || []).length > pageSize, loading: false };
      });
    } catch (err) {
      if (request !== groupHistoryRequest.current) return;
      setError(err.message || translate(langRef.current, 'errLoadCommunity'));
      setGroupHistory(history => ({ ...history, loading: false }));
    }
  }
  useEffect(() => {
    const request = ++groupHistoryRequest.current;
    historyScroll.current = null;
    if (!userId || tab !== 'groups' || !currentGroupId) { setGroupHistory({ id: '', posts: [], authors: [], hasMore: false, loading: false }); return undefined; }
    fetchGroupHistory(currentGroupId, false, request);
    return () => { groupHistoryRequest.current += 1; };
    // The revision refreshes the active thread after mutations and polling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, tab, currentGroupId, communityRevision]);
  useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    if (historyScroll.current) {
      el.scrollTop = historyScroll.current.top + el.scrollHeight - historyScroll.current.height;
      historyScroll.current = null;
    } else el.scrollTop = el.scrollHeight;
  }, [currentGroupId, groupPosts.length, tab, groupView]);
  const currentGroupMembers = currentGroup ? groupMembers.filter(member => member.group_id === currentGroup.id) : [];
  const viewingOther = tab === 'profile' && viewProfileId && viewProfileId !== userId;
  // "Sent" / "Seen" is shown under my most recent message only, like most chat apps.
  const lastMineIndex = messages.map(m => m.sender_id === userId).lastIndexOf(true);
  const shareCandidates = others.filter(p => {
    const q = shareQuery.trim().toLowerCase();
    return !q || display(p).toLowerCase().includes(q) || p.handle?.toLowerCase().includes(q);
  });
  // Forward picker: any contact for a direct message; for a group board
  // post, only students who belong to that group (privacy — the post must
  // not travel outside the group that can already see it).
  const forwardCandidates = !forwardState ? [] : others.filter(p => {
    if (forwardState.membersOnly && !currentGroupMembers.some(member => member.user_id === p.id)) return false;
    const q = forwardQuery.trim().toLowerCase();
    return !q || display(p).toLowerCase().includes(q) || p.handle?.toLowerCase().includes(q);
  });
  if (!supabase) return <div className="auth-wrap"><div className="auth-card"><div className="brand">CampConnect</div><h1>{t('connectDbTitle')}</h1><p className="muted">{t('connectDbBody')}</p></div></div>;
  if (checking) return <div className="center-state">{t('loadingApp')}</div>;
  if (session && recovering) return <><NewPassword t={t} lang={lang} onChangeLang={changeLang} theme={theme} onToggleTheme={toggleTheme} onDone={password => { syncChatBackup(password); setRecovering(false); window.history.replaceState(null, '', window.location.pathname); setFlash(t('passwordChanged')); }}/>{notice && <div className="toast" role="status">{notice}</div>}</>;
  if (!session) return <><Auth notify={setNotice} t={t} lang={lang} onChangeLang={changeLang} theme={theme} onToggleTheme={toggleTheme} onSignInPassword={pw => { signInPasswordRef.current = pw; }}/>{notice && <div className="toast" role="status">{notice}</div>}</>;
  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand">CampConnect</div>
      <nav aria-label={t('mainNav')}>{[['feed', Home], ['notifications', Bell], ['people', Users], ['groups', UsersRound], ['messages', Mail], ['saved', Bookmark], ['profile', User]].map(([id, Icon]) => {
        // "Profile" in the menu means my own profile; viewing someone else's highlights nothing.
        const current = id === 'profile' ? tab === 'profile' && viewProfileId === userId : tab === id;
        return <button key={id} title={navTitles[id]} className={`nav-link ${current ? 'selected' : ''}`} aria-current={current ? 'page' : undefined} onClick={() => (id === 'profile' ? openProfile(userId) : setTab(id))}><Icon size={20} aria-hidden="true"/><span className="nav-label">{navTitles[id]}</span>{badges[id] > 0 && <span className="badge" aria-label={t('newCount', { n: badges[id] })}>{badgeText(badges[id])}</span>}</button>;
      })}</nav>
      <div className="sidebar-bottom"><div className="prefs"><LangToggle t={t} lang={lang} onChange={changeLang}/><ThemeToggle t={t} theme={theme} onToggle={toggleTheme}/></div><div className="account-row"><button type="button" className="account" onClick={() => openProfile(userId)} title={t('viewProfile')}><Avatar profile={mine}/><div><strong><Name profile={mine}/></strong><small translate="no">@{mine?.handle || '...'}</small></div></button><button className="icon-button" aria-label={t('signOut')} title={t('signOut')} onClick={signOut}><LogOut size={18}/></button></div></div>
    </aside>
    <main className="main-panel">
      <header className="main-header"><div><p className="eyebrow">{t('yourCommunity')}</p><h1>{viewingOther ? <Name profile={profileMap.get(viewProfileId) || profileView.data}/> : navTitles[tab]}</h1></div>{tab === 'feed' && !viewingOther && <div className="home-magic" role="img" aria-label="A paper plane carries messages between the Gaigo and IT College logos">
        <span className="home-magic-logo home-magic-logo-left"><img src={gaigoLogo} alt="Gaigo"/></span>
        <span className="home-magic-path" aria-hidden="true"><span className="home-magic-ping home-magic-ping-left"/><span className="home-magic-ping home-magic-ping-right"/><span className="home-magic-plane"><span className="home-magic-plane-inner"><Send size={20}/></span></span></span>
        <span className="home-magic-logo home-magic-logo-right"><img src={itcollegeLogo} alt="IT College"/></span>
      </div>}<div className="header-actions">{tab === 'groups' && <button type="button" className={`icon-button ${showCreateGroup ? 'active' : ''}`} aria-label={t('createGroup')} title={t('createGroup')} aria-expanded={showCreateGroup} onClick={() => { setShowCreateGroup(v => !v); setGroupView('list'); }}><Plus size={20}/></button>}<button className="icon-button" title={t('refresh')} aria-label={t('refresh')} onClick={() => { loadCommunity(true); loadNotifications(); setSavedRevision(value => value + 1); if (tab === 'messages') loadMessages(); if (tab === 'profile') loadProfile(viewProfileId); }}><RefreshCw size={19}/></button></div></header>
      {error && <div className="error-banner" role="alert">{error}<button onClick={() => setError('')} aria-label={t('dismissError')}>x</button></div>}
      {notice && <div className="error-banner" role="status">{notice}<button onClick={() => setNotice('')} aria-label={t('dismissError')}>x</button></div>}
      {tab === 'feed' && <>
        <form className="composer panel" onSubmit={publish}><div className="composer-head"><Avatar profile={mine}/><label htmlFor="post-body">{t('shareThought')}</label></div><textarea id="post-body" value={postText} maxLength={MAX_POST} onChange={e => setPostText(e.target.value)} placeholder={t('whatsHappening')} rows={3}/><div className="audience-inline"><select aria-label={t('postAudience')} value={postAudience} onChange={e => { const next = e.target.value; if (next !== 'school') { dropPreviews(postImages); setPostImages([]); } setPostAudience(next); }}><option value="school">{t('audienceSchool')}</option><option value="selected">{t('audienceSelected')}</option><option value="group">{t('audienceGroup')}</option></select>
          {postAudience === 'selected' && <div className="audience-detail">
            <input aria-label={t('chooseStudents')} value={audienceQuery} onChange={e => setAudienceQuery(e.target.value)} placeholder={t('chooseStudents')}/>
            {chosenStudents.length > 0 && <div className="selected-chips">{chosenStudents.map(person => <button type="button" key={person.id} className="tag" onClick={() => setChosenStudents(prev => prev.filter(p => p.id !== person.id))} aria-label={t('removeRecipient', { name: display(person) })}><Name profile={person}/> ×</button>)}</div>}
            {audienceQuery.trim() && <div className="audience-results">{audienceMatches.filter(p => !chosenStudents.some(chosen => chosen.id === p.id)).map(person => <button type="button" key={person.id} onClick={() => { setChosenStudents(prev => [...prev, person]); setAudienceQuery(''); }}><Avatar profile={person}/><span><Name profile={person}/> <small translate="no">@{person.handle}</small></span></button>)}</div>}
          </div>}
          {postAudience === 'group' && <><select aria-label={t('chooseGroup')} value={postGroup} onChange={e => setPostGroup(e.target.value)}><option value="">{t('chooseGroup')}</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select>{groups.length === 0 && <small>{t('createGroupFirst')}</small>}</>}
          {postAudience !== 'school' && <small className="muted">{t('restrictedTextOnly')}</small>}</div>{postImages.length > 0 && <div className="image-previews">{postImages.map((item, i) => <div className="image-preview" key={item.preview}><img src={item.preview} alt=""/><button type="button" className="preview-remove" onClick={() => removePostImage(i)} disabled={busy !== ''} aria-label={t('removeImage')} title={t('removeImage')}><X size={15}/></button></div>)}</div>}<div className="composer-footer"><div className="composer-tools"><button type="button" className="icon-button" disabled={busy !== '' || postAudience !== 'school' || postImages.length >= MAX_IMAGES} onClick={() => postImageInput.current?.click()} aria-label={t('addImage')} title={t('addImage')}><ImagePlus size={20}/></button><input ref={postImageInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden onChange={e => pickImages(e, postImages.length, items => setPostImages(prev => [...prev, ...items]))}/><small>{postAudience === 'school' && `${t('imageCount', { n: postImages.length, max: MAX_IMAGES })} · `}{postText.length}/{MAX_POST}</small></div><button className="primary" disabled={busy !== '' || (!postText.trim() && !postImages.length)}><Send size={16}/> {busy === 'post' ? t('uploading') : t('post')}</button></div></form>
        <div className="section-heading"><h2>{t('latestPosts')}</h2>{loading && <span>{t('loading')}</span>}</div>
        <div className="collection-chips feed-switch" role="group" aria-label={t('latestPosts')}>
          {[['following', t('feedFollowing')], ['everyone', t('feedEveryone')]].map(([id, label]) => <button key={id} type="button" className={`chip ${feedMode === id ? 'active' : ''}`} aria-pressed={feedMode === id} onClick={() => changeFeedMode(id)}>{label}</button>)}
        </div>
        {!loading && feedPosts.length === 0 && <div className="empty panel">{feedMode === 'following' && posts.length > 0 ? t('noFollowingPosts') : t('noPosts')}</div>}
        {feedPosts.map(renderPost)}
      </>}
      {tab === 'saved' && <div className="saved-posts">
        <div className="section-heading"><h2>{navTitles.saved}</h2>{savedLoading && <span>{t('loading')}</span>}</div>
        <div className="saved-tools panel">
          {/* Facebook-style: "All" plus one button per collection. */}
          <div className="collection-chips" role="group" aria-label={t('filterSaved')}>
            <button type="button" className={`chip ${savedCollectionFilter === 'all' ? 'active' : ''}`} aria-pressed={savedCollectionFilter === 'all'} onClick={() => setSavedCollectionFilter('all')}><Bookmark size={15}/> {t('allSaved')} <span className="chip-count">{savedPostIds.length}</span></button>
            {savedCollections.map(collection => {
              const active = savedCollectionFilter === collection.id;
              return <span key={collection.id} className={`chip-group ${active ? 'active' : ''}`}>
                <button type="button" className={`chip ${active ? 'active' : ''}`} aria-pressed={active} onClick={() => setSavedCollectionFilter(collection.id)}><Folder size={15}/> {collection.name} <span className="chip-count">{savedPostIds.filter(id => savedPostCollections[id] === collection.id).length}</span></button>
                {active && <button type="button" className="chip-delete" disabled={busy !== ''} aria-label={t('deleteCollection')} title={t('deleteCollection')} onClick={() => askConfirm(t('confirmDeleteCollection', { name: collection.name }), t('deleteCollection'), () => deleteSavedCollection(collection))}><Trash2 size={15}/></button>}
              </span>;
            })}
          </div>
          <form className="saved-collection-create" onSubmit={createSavedCollection}>
            <label htmlFor="saved-collection-name">{t('newCollection')}</label>
            <div><input id="saved-collection-name" maxLength={50} value={newSavedCollection} onChange={e => setNewSavedCollection(e.target.value)} placeholder={t('collectionName')} />
              <button className="primary" disabled={busy !== '' || !newSavedCollection.trim()}><Plus size={16}/>{t('createCollection')}</button></div>
          </form>
        </div>
        {!savedLoading && savedPostIds.length === 0 && <div className="empty panel">{t('noSavedPosts')}</div>}
        {!savedLoading && savedPostIds.length > 0 && visibleSavedPostIds.length === 0 && <div className="empty panel">{t('noSavedInCollection')}</div>}
        {visibleSavedPostIds.map(id => {
          const post = savedPosts.find(saved => saved.id === id);
          return post
            ? <div className="saved-post-entry" key={id}>
                {savedCollections.length > 0 && <label className="saved-post-category"><FolderInput size={16} aria-hidden="true"/><select aria-label={t('addToCollection')} value={savedPostCollections[id] || ''} disabled={busy !== ''} onChange={e => assignSavedCollection(id, e.target.value)}>
                  <option value="">{savedPostCollections[id] ? t('removeFromCollection') : t('addToCollection')}</option>
                  {savedCollections.map(collection => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
                </select></label>}
                {renderPost(post)}
              </div>
            : <article className="empty panel saved-unavailable" key={id}><span>{t('savedPostUnavailable')}</span><button type="button" className="secondary" disabled={busy !== ''} onClick={() => toggleSavedPost({ id })}>{t('unsavePost')}</button></article>;
        })}
      </div>}
      {tab === 'notifications' && <div className="notif-list">
        {notifications.length === 0 && <div className="empty panel">{t('noNotifications')}</div>}
        {notifications.map(n => {
          const actor = profileMap.get(n.actor);
          const KindIcon = { like: Heart, comment: MessageCircle, post: Sparkles, follow: UserPlus }[n.kind];
          return <button key={n.key} className={`notif panel ${n.unread || freshNotifs.includes(n.key) ? 'unread' : ''}`} onClick={() => openNotification(n)}>
            <span className="notif-avatar"><Avatar profile={actor}/><span className={`notif-kind kind-${n.kind}`}><KindIcon size={11}/></span></span>
            <span className="notif-body">
              <span><strong><Name profile={actor}/></strong>{t({ like: 'notifLike', comment: 'notifComment', post: 'notifPost', follow: 'notifFollow' }[n.kind])}{n.text && <>{t('quoteSep')}<q>{snip(n.text)}</q></>}</span>
              {n.at && <small>{when(n.at)}</small>}
            </span>
          </button>;
        })}
      </div>}
      {tab === 'people' && <div className="people-section"><label className="search-box"><Search size={19}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('searchPeople')} aria-label={t('searchPeople')}/></label><div className="section-heading"><h2>{t('members')}</h2><span>{searching ? t('searching') : filtered.length}</span></div>{filtered.length === 0 && <div className="empty panel">{query ? t('noMatch') : t('noMembers')}</div>}{filtered.map(p => <div className="member panel" key={p.id}><PersonLink {...linkProps(p.id)} className="member-person"><Avatar profile={p}/><span className="member-info"><strong><Name profile={p}/></strong><small translate="no">@{p.handle}</small>{newFollowerIds.includes(p.id) ? <span className="tag new">{t('newFollower')}</span> : followerIds.has(p.id) && <span className="tag">{t('followsYou')}</span>}</span></PersonLink><div className="member-actions"><button className="secondary" disabled={busy !== ''} onClick={() => toggleFollow(p.id)}>{followingIds.has(p.id) ? <UserCheck size={16}/> : <UserPlus size={16}/>} {followingIds.has(p.id) ? t('following') : t('follow')}</button><button className="secondary" onClick={() => openConversation(p)}><Mail size={16}/> {t('message')}</button></div></div>)}</div>}
      {tab === 'groups' && <div className="groups-layout" data-view={groupView}>
        <input ref={groupAvatarInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={changeGroupAvatar}/>
        <aside className="group-list-pane panel" aria-label={t('yourGroups')}>
          {(showCreateGroup || groups.length === 0) && <form className="group-create-row" onSubmit={createGroup}><input aria-label={t('groupName')} maxLength={80} value={groupName} onChange={e => setGroupName(e.target.value)} placeholder={t('groupName')}/><button className="primary" disabled={busy !== '' || !groupName.trim()} aria-label={t('createGroup')}><Check size={16}/></button></form>}
          <div className="group-rows">
            {groups.length === 0 && <p className="muted">{t('noGroups')}</p>}
            {sortedGroups.map(group => { const last = lastGroupPost(group.id); const author = last && profileMap.get(last.author_id);
              return <button type="button" key={group.id} className={`group-row ${currentGroup?.id === group.id ? 'selected' : ''}`} onClick={() => { setActiveGroup(group.id); setGroupView('thread'); }}>
                <Avatar profile={{ display_name: group.name, avatar_path: group.avatar_path }}/>
                <span className="group-row-text"><strong>{group.name}</strong><small>{last ? <>{last.author_id === userId ? t('you') : <Name profile={author}/>}: {snip(last.body || '', 40)}</> : t('noGroupPostsShort')}</small></span>
                {last && <small className="group-row-time">{when(last.created_at)}</small>}
              </button>; })}
          </div>
        </aside>
        <section className="group-thread panel" aria-label={t('groupPosts')}>
          {!currentGroup ? <div className="empty-message"><UsersRound size={28}/><p>{t('noGroups')}</p></div> : <>
            <div className="group-thread-head">
              <button type="button" className="icon-button group-back" aria-label={t('back')} title={t('back')} onClick={() => setGroupView('list')}><ArrowLeft size={19}/></button>
              <button type="button" className="group-head-info" onClick={() => setShowGroupInfo(true)} aria-label={t('groupInfo')}>
                <Avatar profile={{ display_name: currentGroup.name, avatar_path: currentGroup.avatar_path }}/>
                <span><strong>{currentGroup.name}</strong><small>{t('memberCount', { n: currentGroupMembers.length })}</small></span>
              </button>
              <button type="button" className="icon-button" aria-label={t('groupInfo')} title={t('groupInfo')} onClick={() => setShowGroupInfo(true)}><Info size={19}/></button>
            </div>
            <div className="message-list group-thread-list" ref={threadRef} aria-live="polite">
              {groupHistory.id === currentGroupId && groupHistory.hasMore && <button type="button" className="secondary" disabled={groupHistory.loading} onClick={() => fetchGroupHistory(currentGroupId, true)}>{t('loadOlderGroupPosts')}</button>}
              {groupPosts.length === 0 && !groupHistory.loading && <div className="empty-message">{t('noGroupPosts')}</div>}
              {groupPosts.map(post => { const mine = post.author_id === userId; const author = profileMap.get(post.author_id);
                return <div key={post.id} className={`message-row ${mine ? 'mine' : ''}`} id={`post-${post.id}`}>
                  {!mine && <small className="group-sender"><Avatar profile={author}/> <Name profile={author}/></small>}
                  {editingPost?.id === post.id ? renderPostEditForm() : <div className="message-line"><div className={`message ${mine ? 'mine' : ''}`} onPointerDown={() => startLongPress(`grp:${post.id}`)} onPointerUp={cancelLongPress} onPointerLeave={cancelLongPress} onPointerMove={cancelLongPress} onContextMenu={e => e.preventDefault()}>{post.quoted_body && <div className="quote-block"><small><Name profile={profileMap.get(post.quoted_author_id)}/></small><p>{snip(post.quoted_body, 140)}</p></div>}<p>{renderMessageBody(post.body)}</p>{postImagePaths(post).length > 0 && <div className="group-bubble-images">{postImagePaths(post).map(img => <img key={img} src={publicUrl(POST_IMAGE_BUCKET, img)} alt={t('postImageAlt')}/>)}</div>}
                    <small>{when(post.created_at)}{post.edited_at && ` · ${t('edited')}`}</small></div>
                  <span className={`msg-tools ${menuPost === `grp:${post.id}` ? 'open' : ''}`}>
                    {renderReactButton('grp', post.id)}
                    <button type="button" className="icon-button" aria-label={t('reply')} title={t('reply')} disabled={busy !== ''} onClick={() => setBoardReply(post)}><Reply size={15}/></button>
                    <span className="msg-menu-wrap">
                      <button type="button" className="icon-button" aria-label={t('messageOptions')} title={t('messageOptions')} aria-haspopup="menu" aria-expanded={menuPost === `grp:${post.id}`} disabled={busy !== ''} onClick={e => { e.stopPropagation(); setMenuPost(menuPost === `grp:${post.id}` ? '' : `grp:${post.id}`); }}><MoreHorizontal size={15}/></button>
                      {menuPost === `grp:${post.id}` && <div className="menu panel msg-menu" role="menu">
                        <button role="menuitem" onClick={() => { setMenuPost(''); setForwardState({ text: post.body, membersOnly: true }); setForwardQuery(''); }}><Forward size={16}/> {t('forward')}</button>
                        {mine && <button role="menuitem" onClick={() => { setMenuPost(''); startEditPost(post); }}><Pencil size={16}/> {t('editPost')}</button>}
                        {mine
                        ? <button role="menuitem" className="danger-text" onClick={() => { setMenuPost(''); askConfirm(t('confirmDelete'), t('deletePost'), () => deletePost(post)); }}><Trash2 size={16}/> {t('deletePost')}</button>
                        : <button role="menuitem" onClick={() => { setMenuPost(''); setReportTarget({ type: 'post', id: post.id }); }}><Flag size={16}/> {t('reportPost')}</button>}
                      </div>}
                    </span>
                  </span></div>}
                  {editingPost?.id !== post.id && renderReactionChips('grp', post.id)}
                </div>; })}
            </div>
            {boardReply && <div className="quote-banner"><Reply size={14}/><span className="quote-banner-text"><strong><Name profile={profileMap.get(boardReply.author_id)}/></strong> {snip(boardReply.body || '', 80)}</span><button type="button" className="icon-button" disabled={busy !== ''} aria-label={t('cancel')} title={t('cancel')} onClick={() => setBoardReply(null)}><X size={14}/></button></div>}
            <form className="message-form" onSubmit={postToBoard}>
              <input aria-label={t('groupBoardPlaceholder', { name: currentGroup.name })} placeholder={t('groupBoardPlaceholder', { name: currentGroup.name })} maxLength={MAX_POST} value={boardText} onChange={e => setBoardText(e.target.value)}/>
              <button className="primary" disabled={busy !== '' || !boardText.trim()} aria-label={t('post')}><Send size={17}/></button>
            </form>
          </>}
        </section>
        {showGroupInfo && currentGroup && <div className="modal-backdrop" onClick={() => { setShowGroupInfo(false); setGroupEditName(null); }}>
          <section className="modal panel group-info" role="dialog" aria-modal="true" aria-label={t('groupInfo')} onClick={e => e.stopPropagation()}>
            <div className="group-info-head"><h2>{t('groupInfo')}</h2><button type="button" className="icon-button" aria-label={t('cancel')} onClick={() => { setShowGroupInfo(false); setGroupEditName(null); }}><X size={18}/></button></div>
            {groupEditName !== null && currentGroup.owner_id === userId
              ? <form className="group-rename" onSubmit={renameGroup}><input aria-label={t('groupName')} maxLength={80} value={groupEditName} onChange={e => setGroupEditName(e.target.value)} autoFocus/><button className="primary" disabled={busy !== '' || !groupEditName.trim()}>{t('saveProfile')}</button><button type="button" className="secondary" onClick={() => setGroupEditName(null)}>{t('cancel')}</button></form>
              : <div className="group-title"><div className={`avatar-wrap ${busy === 'group-photo' ? 'uploading' : ''}`}><Avatar profile={{ display_name: currentGroup.name, avatar_path: currentGroup.avatar_path }}/>{currentGroup.owner_id === userId && <button type="button" className="avatar-edit group-avatar-edit" disabled={busy !== ''} onClick={() => groupAvatarInput.current?.click()} aria-label={currentGroup.avatar_path ? t('changePhoto') : t('addPhoto')} title={currentGroup.avatar_path ? t('changePhoto') : t('addPhoto')}><Camera size={14}/></button>}</div><h2>{currentGroup.name}</h2>{currentGroup.owner_id === userId && <button type="button" className="icon-button group-edit-btn" onClick={() => setGroupEditName(currentGroup.name)} aria-label={t('editGroup')} title={t('editGroup')}><Pencil size={14}/></button>}</div>}
            <p className="muted">{t('groupPostsHint')}</p>
            <h3>{t('groupMembers')}</h3>
            <div className="group-member-list">{currentGroupMembers.map(member => { const person = profileMap.get(member.user_id); return <div className="group-member" key={member.user_id}><Avatar profile={person}/><span><strong><Name profile={person}/></strong><small translate="no">@{person?.handle || 'member'} · {t('joinedGroup', { date: when(member.joined_at) })}</small></span>{currentGroup.owner_id === userId && member.user_id !== userId && <button type="button" className="secondary" disabled={busy !== ''} onClick={() => askConfirm(t('confirmRemoveGroupMember', { name: display(person) }), t('removeMember'), () => changeGroupMember(currentGroup.id, member.user_id, true))}>{t('removeMember')}</button>}</div>; })}</div>
            {currentGroup.owner_id === userId && <div className="group-invite"><label>{t('addMember')}<input value={memberQuery} onChange={e => setMemberQuery(e.target.value)} placeholder={t('searchPeople')}/></label>{memberQuery.trim() && <div className="audience-results">{memberMatches.filter(person => !currentGroupMembers.some(member => member.user_id === person.id)).map(person => <button type="button" key={person.id} disabled={busy !== ''} onClick={() => changeGroupMember(currentGroup.id, person.id)}><Avatar profile={person}/><span><Name profile={person}/> <small translate="no">@{person.handle}</small></span><UserPlus size={16}/></button>)}</div>}</div>}
            <div className="group-danger">{currentGroup.owner_id === userId
              ? <button type="button" className="danger-button" disabled={busy !== ''} onClick={() => askConfirm(t('confirmDeleteGroup', { name: currentGroup.name }), t('deleteGroup'), () => leaveOrDeleteGroup(currentGroup))}><Trash2 size={16}/> {t('deleteGroup')}</button>
              : <button type="button" className="danger-button" disabled={busy !== ''} onClick={() => askConfirm(t('confirmLeaveGroup', { name: currentGroup.name }), t('leaveGroup'), () => leaveOrDeleteGroup(currentGroup))}><LogOut size={16}/> {t('leaveGroup')}</button>}</div>
          </section>
        </div>}
      </div>}
      {tab === 'messages' && <>
        {chatKeyLoading && <div className="empty panel">{t('loadingPrivateChat')}</div>}
        {!chatKeyLoading && !chatIdentity && <div className="empty panel">{t('chatUnavailable')}</div>}
        {!chatKeyLoading && chatIdentity?.status === 'new' && <div className="panel chat-setup"><Shield size={28}/><h2>{t('enablePrivateChat')}</h2><p>{t('enablePrivateChatNote')}</p><button className="primary" disabled={busy !== ''} onClick={enableChat}>{t('createChatKey')}</button></div>}
        {!chatKeyLoading && chatIdentity?.status === 'restore' && <div className="panel chat-setup"><Shield size={28}/><h2>{t('restorePrivateChat')}</h2><p>{t('restorePrivateChatNote')}</p>{pwBackup === 'current' && <><form onSubmit={restoreChatWithPassword} className="stack-form"><label>{t('password')}<input required type="password" autoComplete="current-password" value={restorePassword} onChange={e => setRestorePassword(e.target.value)}/></label>{pwRestoreError && <p className="error-text" role="alert">{pwRestoreError}</p>}<button className="primary" disabled={busy !== ''}>{busy === 'chat-restore-password' ? t('pleaseWait') : t('restoreWithPassword')}</button></form><p className="muted">{t('restorePasswordHint')} {t('restorePreviousPasswordHint')}</p></>}{(pwBackup === 'none' || pwBackup === 'stale') && <p className="muted">{t('noPasswordBackup')}</p>}<form onSubmit={restoreChat} className="stack-form"><label>{t('recoveryCode')}<input required value={recoveryInput} onChange={e => setRecoveryInput(e.target.value)} autoComplete="off"/></label><button className="primary" disabled={busy !== ''}>{busy === 'chat-restore' ? t('pleaseWait') : t('restoreChat')}</button></form><div className="reset-chat"><p className="muted">{t('lostRecoveryNote')}</p><button className="secondary" disabled={busy !== ''} onClick={resetChat}>{t('resetChatKey')}</button></div></div>}
        {!chatKeyLoading && chatIdentity?.status === 'ready' && <>
          <div className="chat-security-note"><Shield size={17}/><span>{t('chatSecurityNote')}</span></div>
          <div className="messages-layout"><div className="contact-list panel"><h2>{t('newConversation')}</h2><p className="muted">{t('chooseMember')}</p>{contacts.map(p => <button key={p.id} className={`contact ${recipient === p.id ? 'selected' : ''}`} onClick={() => { messageRequest.current += 1; setMessages([]); selectRecipient(p.id); }}><Avatar profile={p}/><span><strong><Name profile={p}/></strong><small translate="no">@{p.handle}</small></span>{unreadBySender[p.id] > 0 && <span className="badge" aria-label={t('unreadCount', { n: unreadBySender[p.id] })}>{badgeText(unreadBySender[p.id])}</span>}</button>)}{others.length === 0 && <p className="muted">{t('noMembers')}</p>}</div><section className="conversation panel notranslate" translate="no" aria-label={t('conversation')}>{recipient ? <><div className="conversation-header"><PersonLink {...linkProps(recipient)} className="post-person"><Avatar profile={profileMap.get(recipient)}/><strong><Name profile={profileMap.get(recipient)}/></strong></PersonLink><button className="secondary block-button" disabled={busy !== ''} onClick={() => toggleBlock()}>{blockedIds.includes(recipient) ? t('unblock') : t('block')}</button><button className="icon-button" aria-label={t('refreshMessages')} onClick={loadMessages}><RefreshCw size={17}/></button></div><div className="key-fingerprints"><small>{t('yourChatKey')}: <code>{chatIdentity.fingerprint}</code></small><small>{t('contactChatKey')}: {recipientFingerprint ? <code>{recipientFingerprint}</code> : t('contactKeyMissing')}</small>{recipientFingerprint && recipientKeyChanged && <div className="verify-key key-changed" role="status"><p>{t('contactKeyChanged')}</p><button className="secondary" onClick={acceptRecipientKey}>{t('dismissKeyChange')}</button></div>}{recipientFingerprint && verifiedRecipientFingerprint !== recipientFingerprint && <details className="verify-key"><summary>{t('optionalVerify')}</summary><p>{t('compareContactKey')}</p><button className="secondary" onClick={verifyRecipientKey}>{t('verifiedContactKey')}</button></details>}{recipientFingerprint && verifiedRecipientFingerprint === recipientFingerprint && <small className="verified-key">{t('contactKeyVerified')}</small>}</div><div className="message-list" aria-live="polite">{messages.length === 0 && <div className="empty-message">{t('noMessages')}</div>}{messages.map((m, i) => { const mine = m.sender_id === userId; const quotedTarget = m.replyTo ? messages.find(q => q.id === m.replyTo.id) : null; return <div key={m.id} className={`message-row ${mine ? 'mine' : ''}`}><div className="message-line"><div className={`message ${mine ? 'mine' : ''} ${m.failed ? 'message-failed' : ''}`} onPointerDown={() => startLongPress(`dm:${m.id}`)} onPointerUp={cancelLongPress} onPointerLeave={cancelLongPress} onPointerMove={cancelLongPress} onContextMenu={e => e.preventDefault()}>{m.forwarded && <small className="forwarded-label"><Forward size={12}/> {t('forwarded')}</small>}{m.replyTo && <div className="quote-block"><small><Name profile={profileMap.get(m.replyTo.senderId)}/></small><p>{quotedTarget && !quotedTarget.failed ? snip(quotedTarget.text, 140) : (m.replyTo.snippet || t('quotedMessageUnavailable'))}</p></div>}<p>{m.failed ? m.text : renderMessageBody(m.text)}</p>{m.legacy && <small>{t('legacyMessage')}</small>}<small>{when(m.created_at)}{m.edited_at && ` · ${t('edited')}`}</small></div>{!m.failed && <span className={`msg-tools ${menuPost === `dm:${m.id}` ? 'open' : ''}`}>{renderReactButton('dm', m.id)}<button type="button" className="icon-button" disabled={busy !== ''} aria-label={t('reply')} title={t('reply')} onClick={() => startReplyMessage(m)}><Reply size={15}/></button><span className="msg-menu-wrap"><button type="button" className="icon-button" disabled={busy !== ''} aria-label={t('messageOptions')} title={t('messageOptions')} aria-haspopup="menu" aria-expanded={menuPost === `dm:${m.id}`} onClick={e => { e.stopPropagation(); setMenuPost(menuPost === `dm:${m.id}` ? '' : `dm:${m.id}`); }}><MoreHorizontal size={15}/></button>{menuPost === `dm:${m.id}` && <div className="menu panel msg-menu" role="menu"><button role="menuitem" onClick={() => { setMenuPost(''); setForwardState({ text: m.text, membersOnly: false }); setForwardQuery(''); }}><Forward size={16}/> {t('forward')}</button>{mine && m.encryption_version === 1 && <button role="menuitem" onClick={() => { setMenuPost(''); startEditMessage(m); }}><Pencil size={16}/> {t('editMessage')}</button>}{mine && <button role="menuitem" className="danger-text" onClick={() => { setMenuPost(''); askConfirm(t('confirmDeleteMessage'), t('deleteMessage'), () => removeMessage(m)); }}><Trash2 size={16}/> {t('deleteMessage')}</button>}</div>}</span></span>}</div>{!m.failed && renderReactionChips('dm', m.id)}{i === lastMineIndex && 'read_at' in m && <span className={`message-status ${m.read_at ? 'seen' : ''}`}>{m.read_at ? <><CheckCheck size={14}/> {t('seen')} · {new Date(m.read_at).toLocaleTimeString(localeFor(lang), { hour: 'numeric', minute: '2-digit' })}</> : <><Check size={14}/> {t('sent')}</>}</span>}</div>; })}</div>{(replyToMessage || editingMessage) && <div className="quote-banner">{editingMessage ? <Pencil size={14}/> : <Reply size={14}/>}<span className="quote-banner-text">{editingMessage ? <>{t('editMessage')}: {snip(editingMessage.text, 80)}</> : <><strong><Name profile={profileMap.get(replyToMessage.sender_id)}/></strong> {snip(replyToMessage.text, 80)}</>}</span><button type="button" className="icon-button" disabled={busy !== ''} aria-label={t('cancel')} title={t('cancel')} onClick={() => { setReplyToMessage(null); if (editingMessage) { setEditingMessage(null); setMessageText(''); } }}><X size={14}/></button></div>}<form className="message-form" onSubmit={sendMessage}><input aria-label={t('writeMessage')} placeholder={!recipientKey ? t('contactKeyMissing') : t('writeMessage')} maxLength={MAX_MESSAGE} value={messageText} onChange={e => setMessageText(e.target.value)} disabled={!recipientKey || blockedIds.includes(recipient)}/><button className="primary" disabled={busy !== '' || !messageText.trim() || !recipientKey || blockedIds.includes(recipient)} aria-label={t('sendMessage')}><Send size={17}/></button></form></> : <div className="empty-message"><Mail size={28}/><p>{t('selectSomeone')}</p></div>}</section></div>
        </>}
      </>}
      {tab === 'profile' && renderProfile()}
      {tab === 'post' && <div className="single-post">
        <button type="button" className="back-button" onClick={() => setTab('feed')}><ArrowLeft size={17}/> {t('backHome')}</button>
        {focusPost.loading && !focusPost.post ? <div className="empty panel">{t('loading')}</div> : focusPost.post ? renderPost(focusPost.post) : <div className="empty panel">{t('postNotFound')}</div>}
      </div>}
    </main>
    {flash && <div className="toast" role="status">{flash}</div>}
    {shareTarget && <div className="modal-backdrop" onClick={() => { setShareTarget(null); setShareQuery(''); }}>
      <div className="modal panel share-modal" role="dialog" aria-modal="true" aria-label={t('sendInMessage')} onClick={e => e.stopPropagation()}>
        <h2>{t('sendInMessage')}</h2>
        <label className="search-box"><Search size={17}/><input autoFocus value={shareQuery} onChange={e => setShareQuery(e.target.value)} placeholder={t('searchPeople')} aria-label={t('searchPeople')}/></label>
        <div className="share-list">
          {shareCandidates.length === 0 && <p className="muted">{t('noMatch')}</p>}
          {shareCandidates.map(p => <button key={p.id} type="button" className="contact" onClick={() => sendShare(p)}><Avatar profile={p}/><span><strong><Name profile={p}/></strong><small translate="no">@{p.handle}</small></span><Send size={16} className="share-send"/></button>)}
        </div>
        <div className="form-actions-inline"><button className="secondary" onClick={() => { setShareTarget(null); setShareQuery(''); }}>{t('cancel')}</button></div>
      </div>
    </div>}
    {forwardState && <div className="modal-backdrop" onClick={() => { setForwardState(null); setForwardQuery(''); }}>
      <div className="modal panel share-modal" role="dialog" aria-modal="true" aria-label={t('forwardTo')} onClick={e => e.stopPropagation()}>
        <h2>{t('forwardTo')}</h2>
        <label className="search-box"><Search size={17}/><input autoFocus value={forwardQuery} onChange={e => setForwardQuery(e.target.value)} placeholder={t('searchPeople')} aria-label={t('searchPeople')}/></label>
        <div className="share-list">
          {forwardCandidates.length === 0 && <p className="muted">{t('noMatch')}</p>}
          {forwardCandidates.map(p => <button key={p.id} type="button" className="contact" disabled={busy !== ''} onClick={() => forwardMessageTo(p)}><Avatar profile={p}/><span><strong><Name profile={p}/></strong><small translate="no">@{p.handle}</small></span><Forward size={16} className="share-send"/></button>)}
        </div>
        <div className="form-actions-inline"><button className="secondary" onClick={() => { setForwardState(null); setForwardQuery(''); }}>{t('cancel')}</button></div>
      </div>
    </div>}
    {likersTarget && <div className="modal-backdrop" onClick={() => setLikersTarget(null)}>
      <div className="modal panel share-modal" role="dialog" aria-modal="true" aria-label={t('likedBy')} onClick={e => e.stopPropagation()}>
        <h2>{t('likedBy')}</h2>
        <div className="share-list">
          {likersTarget.loading && <p className="muted">{t('loading')}</p>}
          {!likersTarget.loading && likersTarget.people.length === 0 && <p className="muted">{t('noLikesYet')}</p>}
          {likersTarget.people.map(p => <button key={p.id} type="button" className="contact" onClick={() => { setLikersTarget(null); openProfile(p.id); }}><Avatar profile={p}/><span><strong><Name profile={p}/></strong><small translate="no">@{p.handle}</small></span><Heart size={15} className="share-send" fill="currentColor"/></button>)}
        </div>
        <div className="form-actions-inline"><button className="secondary" onClick={() => setLikersTarget(null)}>{t('cancel')}</button></div>
      </div>
    </div>}
    {shareToFeedTarget && <div className="modal-backdrop" onClick={() => setShareToFeedTarget(null)}>
      <form className="modal panel share-modal" role="dialog" aria-modal="true" aria-label={t('shareToProfile')} onClick={e => e.stopPropagation()} onSubmit={shareToProfile}>
        <h2>{t('shareToProfile')}</h2>
        <div className="quote-block"><small><Name profile={profileMap.get(shareToFeedTarget.author_id)}/></small><p>{snip(shareToFeedTarget.body || '', 140) || t('quotedMessageUnavailable')}</p></div>
        <textarea className="share-caption" autoFocus maxLength={MAX_POST} rows={3} value={shareCaption} onChange={e => setShareCaption(e.target.value)} placeholder={t('shareCaptionPlaceholder')} aria-label={t('shareCaptionPlaceholder')}/>
        <div className="form-actions-inline"><button type="button" className="secondary" onClick={() => setShareToFeedTarget(null)}>{t('cancel')}</button><button className="primary" disabled={busy !== ''}>{busy === 'share' ? t('saving') : t('share')}</button></div>
      </form>
    </div>}
    {reportTarget && <ReportDialog t={t} busy={busy !== ''} onCancel={() => setReportTarget(null)} onSubmit={submitReport}/>}
    {savePicker && <div className="modal-backdrop save-picker-backdrop" onClick={() => setSavePicker(null)} onKeyDown={e => { if (e.key === 'Escape') setSavePicker(null); }}>
      <div className="modal panel save-picker" role="dialog" aria-modal="true" aria-label={t('saveTo')} onClick={e => e.stopPropagation()}>
        <h2>{t('saveTo')}</h2>
        <div className="save-picker-list">
          {savedCollections.map(collection => <button key={collection.id} type="button" className="save-picker-item" disabled={busy !== ''} onClick={() => savePostTo(savePicker.post, collection)}>
            <span className="save-picker-icon"><Folder size={20}/></span>
            <span className="save-picker-text"><strong>{collection.name}</strong><small>{t('collectionPostCount', { n: savedPostIds.filter(id => savedPostCollections[id] === collection.id).length })}</small></span>
          </button>)}
          <button type="button" className="save-picker-item" disabled={busy !== ''} onClick={() => savePostTo(savePicker.post, null)}>
            <span className="save-picker-icon plain"><Bookmark size={20}/></span>
            <span className="save-picker-text"><strong>{t('justSave')}</strong><small>{t('justSaveHint')}</small></span>
          </button>
        </div>
        <form className="save-picker-new" onSubmit={createCollectionAndSave}>
          <input autoFocus maxLength={50} value={savePicker.newName} onChange={e => setSavePicker(prev => ({ ...prev, newName: e.target.value }))} placeholder={t('newCollectionName')} aria-label={t('newCollectionName')}/>
          <button className="primary" disabled={busy !== '' || !savePicker.newName.trim()}><Plus size={16}/> {t('createAndSave')}</button>
        </form>
        <div className="form-actions-inline"><button type="button" className="secondary" onClick={() => setSavePicker(null)}>{t('cancel')}</button></div>
      </div>
    </div>}
    {confirmBox && <ConfirmDialog message={confirmBox.message} confirmLabel={confirmBox.confirmLabel} cancelLabel={t('cancel')} onCancel={() => setConfirmBox(null)} onConfirm={() => { const run = confirmBox.onConfirm; setConfirmBox(null); run(); }}/>}
    {tab !== 'messages' && <>
      <button type="button" className="chat-bubble" aria-label={t('navMessages')} title={t('navMessages')}
        style={bubblePos ? { left: bubblePos.x, top: bubblePos.y, right: 'auto', bottom: 'auto' } : undefined}
        onPointerDown={e => { bubbleDrag.current = { startX: e.clientX, startY: e.clientY, origX: bubblePos?.x ?? window.innerWidth - 76, origY: bubblePos?.y ?? window.innerHeight - 96, moved: false }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={e => { const d = bubbleDrag.current; if (!d) return; const dx = e.clientX - d.startX; const dy = e.clientY - d.startY; if (Math.abs(dx) + Math.abs(dy) > 6) d.moved = true; if (d.moved) setBubblePos({ x: Math.min(Math.max(4, d.origX + dx), window.innerWidth - 64), y: Math.min(Math.max(4, d.origY + dy), window.innerHeight - 64) }); }}
        onPointerUp={() => { const d = bubbleDrag.current; bubbleDrag.current = null; if (d && !d.moved) setBubbleOpen(v => !v); }}>
        {(() => { const unreadPerson = contacts.find(person => unreadBySender[person.id] > 0); return unreadPerson ? <Avatar profile={unreadPerson}/> : <Mail size={24}/>; })()}
        {unreadMessages > 0 && <span className="badge chat-bubble-badge">{badgeText(unreadMessages)}</span>}
      </button>
      {bubbleOpen && <section className="chat-bubble-panel panel" aria-label={t('navMessages')}>
        <div className="chat-bubble-head">
          {bubbleChat
            ? <><button type="button" className="icon-button" aria-label={t('back')} title={t('back')} onClick={() => setBubbleChat('')}><ArrowLeft size={17}/></button><Avatar profile={profileMap.get(bubbleChat)}/><strong><Name profile={profileMap.get(bubbleChat)}/></strong></>
            : <strong>{t('navMessages')}</strong>}
          <span className="chat-bubble-head-actions">
            <button type="button" className="icon-button" aria-label={t('navMessages')} title={t('navMessages')} onClick={() => { setBubbleOpen(false); setTab('messages'); }}><Mail size={16}/></button>
            <button type="button" className="icon-button" aria-label={t('cancel')} title={t('cancel')} onClick={() => setBubbleOpen(false)}><X size={16}/></button>
          </span>
        </div>
        {!bubbleChat && <div className="chat-bubble-list">
          {contacts.map(person => <button key={person.id} type="button" className="contact" onClick={() => { messageRequest.current += 1; setMessages([]); setSelectedProfile(person); selectRecipient(person.id); setBubbleChat(person.id); }}><Avatar profile={person}/><span><strong><Name profile={person}/></strong><small translate="no">@{person.handle}</small></span>{unreadBySender[person.id] > 0 && <span className="badge">{badgeText(unreadBySender[person.id])}</span>}</button>)}
          {contacts.length === 0 && <p className="muted">{t('noMembers')}</p>}
        </div>}
        {bubbleChat && <>
          <div className="chat-bubble-messages" aria-live="polite" ref={bubbleMessagesRef}>
            {messages.length === 0 && <div className="empty-message">{t('noMessages')}</div>}
            {messages.map(m => <div key={m.id} className={`message-row ${m.sender_id === userId ? 'mine' : ''}`}><div className={`message ${m.sender_id === userId ? 'mine' : ''} ${m.failed ? 'message-failed' : ''}`}><p>{m.failed ? m.text : renderMessageBody(m.text)}</p><small>{when(m.created_at)}</small></div></div>)}
          </div>
          <form className="message-form" onSubmit={sendMessage}><input aria-label={t('writeMessage')} placeholder={!recipientKey ? t('contactKeyMissing') : t('writeMessage')} maxLength={MAX_MESSAGE} value={messageText} onChange={e => setMessageText(e.target.value)} disabled={!recipientKey || blockedIds.includes(recipient)}/><button className="primary" disabled={busy !== '' || !messageText.trim() || !recipientKey || blockedIds.includes(recipient)} aria-label={t('sendMessage')}><Send size={17}/></button></form>
        </>}
      </section>}
    </>}
    {lightbox && <Lightbox
      t={t}
      urls={lightbox.paths.map(p => publicUrl(POST_IMAGE_BUCKET, p))}
      index={lightbox.index}
      onIndex={index => setLightbox(prev => ({ ...prev, index }))}
      onClose={() => setLightbox(null)}
      post={lightbox.post}
      canReport={lightbox.post.author_id !== userId}
      likeCount={counts.find(item => item.post_id === lightbox.post.id)?.like_count ?? 0}
      commentCount={counts.find(item => item.post_id === lightbox.post.id)?.comment_count ?? 0}
      liked={likes.some(item => item.post_id === lightbox.post.id)}
      saved={savedPostIds.includes(lightbox.post.id)}
      busy={busy !== ''}
      onLike={() => mutate('like', () => likes.some(item => item.post_id === lightbox.post.id)
        ? supabase.from('likes').delete().eq('post_id', lightbox.post.id).eq('user_id', userId)
        : supabase.from('likes').insert({ post_id: lightbox.post.id, user_id: userId }))}
      onComment={() => { const id = lightbox.post.id; setLightbox(null); loadComments(id); setOpenComments(prev => ({ ...prev, [id]: true })); }}
      onSave={() => toggleSavedPost(lightbox.post)}
      onShare={() => { const post = lightbox.post; setLightbox(null); setShareTarget(post); setShareQuery(''); }}
      onCopyLink={() => copyPostLink(lightbox.post)}
      onReport={() => { const id = lightbox.post.id; setLightbox(null); setReportTarget({ type: 'post', id }); }}
    />}
  </div>;
}
