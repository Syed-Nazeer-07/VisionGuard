import { AuthField } from '../components/auth/AuthField';
import { ThemeControl } from '../components/theme/ThemeControl';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, KeyRound, LockKeyhole, Save, ShieldCheck, UserRound, SlidersHorizontal, HardDrive } from 'lucide-react';
import { useAuthStore } from '../store/auth';
import { supabase, supabaseConfig } from '../lib/supabase';
import { keepsVideo, localAnalysisStorage, setKeepsVideo } from '../services/localAnalysisStorage';

type Section = 'profile' | 'appearance' | 'workspace' | 'security' | 'storage' | 'about';
const START_PAGES = [
  { value: '/app', label: 'Overview' },
  { value: '/app/monitor', label: 'Live monitoring' },
  { value: '/app/analyze', label: 'Live analysis' },
  { value: '/app/videos', label: 'History' },
  { value: '/app/analytics', label: 'Analytics' },
  { value: '/app/cases', label: 'Incidents' },
  { value: '/app/reports', label: 'Reports' }
];

export default function Settings() {
  const { user, profile, settings, updateProfile, updateSettings } = useAuthStore();
  const [section, setSection] = useState<Section>('profile');
  const [name, setName] = useState('');
  const [organization, setOrganization] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [startPage, setStartPage] = useState('/app');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [keepVideo, setKeepVideo] = useState(() => !!user && keepsVideo(user.id));
  const [savedVideo, setSavedVideo] = useState('');
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);

  useEffect(() => {
    setName(profile?.name || user?.user_metadata?.full_name || '');
    setOrganization(profile?.organization || '');
    setTimezone(profile?.timezone || 'UTC');
    const destination = settings?.default_landing_page || '/app';
    setStartPage(START_PAGES.some(item => item.value === destination) ? destination : '/app');
  }, [user?.id, user?.user_metadata?.full_name, profile, settings]);

  useEffect(() => {
    if (section !== 'storage' || !user?.id) return;
    let alive = true;
    setKeepVideo(keepsVideo(user.id));
    localAnalysisStorage.loadVideo(user.id).then(saved => { if (alive) setSavedVideo(saved?.name ?? ''); }, () => {});
    return () => { alive = false; };
  }, [section, user?.id]);

  const deleteSavedVideo = async () => {
    if (!user) return;
    try {
      await localAnalysisStorage.clearVideo(user.id);
      await localAnalysisStorage.clearPosition(user.id);
      setSavedVideo('');
      setFeedback({ok:true,text:'The video was removed from this device.'});
    } catch (cause) {
      setFeedback({ok:false,text:'Could not remove the video: ' + String(cause)});
    }
  };

  const save = async () => {
    if (!user || saving || section === 'storage' || section === 'about') return;
    setFeedback(null);
    if (supabaseConfig.isMock) {
      setFeedback({ok:false,text:'Settings require a connected Supabase account.'});
      return;
    }
    setSaving(true);
    try {
      if (section === 'profile') {
        const values = {
          name: name.trim(),
          organization: organization.trim(),
          timezone: timezone.trim()
        };
        try { new Intl.DateTimeFormat('en', { timeZone: values.timezone }).format(); } catch { throw Error('Enter a valid timezone, such as Asia/Kolkata or UTC.'); }
        if (values.name.length < 2) throw Error('Enter a display name of at least two characters.');
        const { error } = await supabase.from('profiles').update(values).eq('id',user.id)
          .select('id').single();
        if (error) throw error;
        updateProfile(values);
      } else if (section === 'workspace') {
        if (!START_PAGES.some(page => page.value === startPage)) {
          throw Error('Select a valid workspace start page.');
        }
        const { error } = await supabase.from('user_settings')
          .upsert({id:user.id,default_landing_page:startPage}, {onConflict:'id'})
          .select('id').single();
        if (error) throw error;
        updateSettings({default_landing_page:startPage});
      } else {
        if (newPassword.length < 8) throw Error('Use at least 8 characters for a new password.');
        if (newPassword !== confirmPassword) throw Error('Passwords do not match.');
        const { error } = await supabase.auth.updateUser({password:newPassword});
        if (error) throw error;
        setNewPassword('');
        setConfirmPassword('');
      }
      setFeedback({ok:true,text:section === 'security' ? 'Password updated.' : 'Changes saved to your account.'});
    } catch (cause) {
      setFeedback({ok:false,text:cause instanceof Error ? cause.message : 'Could not save settings.'});
    } finally {
      setSaving(false);
    }
  };

  const sectionButtons = [
    {id:'profile' as const,label:'Profile',description:'Your account details',icon:UserRound},
    {id:'appearance' as const,label:'Appearance',description:'Light, dark or system',icon:SlidersHorizontal},
    {id:'workspace' as const,label:'Workspace',description:'Default starting page',icon:SlidersHorizontal},
    {id:'security' as const,label:'Security',description:'Password and account access',icon:ShieldCheck},
    {id:'storage' as const,label:'Storage',description:'Videos kept on this device',icon:HardDrive},
    {id:'about' as const,label:'About',description:'How it works and support',icon:LockKeyhole}
  ];

  return <div className="vg-page">
    <header className="vg-page-header">
      <div><h1>Settings</h1><p>Manage your profile, workspace defaults and account security.</p></div>
    </header>
    <div className="vg-settings-layout grid gap-5 lg:grid-cols-[245px_minmax(0,1fr)]">
      <aside className="space-y-3">
        <nav className="vg-panel vg-settings-navigation space-y-1 p-2" aria-label="Settings sections">
          {sectionButtons.map(item => {
            const Icon = item.icon;
            return <button key={item.id} type="button" onClick={() => {
              setSection(item.id);setFeedback(null);setNewPassword('');setConfirmPassword('');
            }} aria-pressed={section === item.id}
              disabled={saving} className="vg-settings-tab flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left transition-colors">
              <Icon size={18} className="shrink-0"/>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{item.label}</span>
                <span className="mt-0.5 block text-[11px] text-[var(--vg-subtext)]">{item.description}</span>
              </span>
            </button>;
          })}
        </nav>
        <section className="vg-panel vg-settings-account space-y-2 p-4">
          <p className="text-xs font-semibold text-slate-800">Account access</p>
          <p className="break-all text-xs text-slate-600">{user?.email || 'Not signed in'}</p>
        </section>
      </aside>
      <section className="vg-panel h-fit overflow-hidden">
        <div className="vg-section-head">
          <div>
            <h2>{sectionButtons.find(item=>item.id===section)?.label}</h2>
            <p className="vg-section-subtitle">{sectionButtons.find(item=>item.id===section)?.description}</p>
          </div>

        </div>
        <div className="space-y-5 p-5 sm:p-7">
          {section==='profile' && <>
            <p className="text-sm text-slate-500">These details appear with your account and are stored in your workspace profile.</p>
            <div>
              <label htmlFor="settings-name" className="mb-1.5 block text-xs font-semibold text-slate-700">Display name</label>
              <input id="settings-name" className="vg-field w-full" value={name} onChange={e=>setName(e.target.value)} maxLength={120}/>
            </div>
            <div>
              <label htmlFor="settings-organization" className="mb-1.5 block text-xs font-semibold text-slate-700">Organization (optional)</label>
              <input id="settings-organization" className="vg-field w-full" value={organization} onChange={e=>setOrganization(e.target.value)} maxLength={200}/>
            </div>
            <div>
              <label htmlFor="settings-timezone" className="mb-1.5 block text-xs font-semibold text-slate-700">Timezone</label>
              <input id="settings-timezone" className="vg-field w-full" value={timezone} onChange={e=>setTimezone(e.target.value)} maxLength={64} placeholder="Asia/Kolkata"/>
              <p className="mt-1.5 text-xs text-slate-500">Example: Asia/Kolkata, UTC, America/New_York</p>
            </div>
          </>}
          {section==='appearance' && <div className="vg-settings-appearance">
            <div><p className="font-semibold">Color theme</p><p className="vg-section-subtitle">Applies across VisionGuard in this browser.</p></div>
            <ThemeControl expanded/>
          </div>}
          {section==='workspace' && <>
            <div>
              <label htmlFor="settings-start" className="mb-1.5 block text-xs font-semibold text-slate-700">Default start page</label>
              <select id="settings-start" className="vg-field w-full" value={startPage} onChange={e=>setStartPage(e.target.value)}>
                {START_PAGES.map(page=><option key={page.value} value={page.value}>{page.label}</option>)}
              </select>
              <p className="mt-2 text-xs text-slate-500">Saved to your account. Different users can choose different pages.</p>
            </div>
          </>}
          {section==='storage' && <>
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" className="mt-1" checked={keepVideo} disabled={!user} onChange={event => {
                if (!user) return;
                setKeepsVideo(user.id, event.target.checked);
                setKeepVideo(event.target.checked);
              }}/>
              <span><span className="block font-semibold">Keep uploaded videos on this device</span>
                <span className="vg-section-subtitle">The last video you opened in Live analysis is still there when you come back or restart the app. It is not uploaded.</span></span>
            </label>
            {savedVideo && <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="min-w-0 break-all">{savedVideo}</span>
              <button type="button" className="vg-secondary" onClick={() => void deleteSavedVideo()}>Remove from this device</button>
            </div>}
            <p className="vg-section-subtitle">Session history and review flags are saved to your account.</p>
          </>}
          {section==='about' && <div className="space-y-5 text-sm text-slate-600">
            <h3 className="font-semibold text-slate-900">About VisionGuard</h3>
            <p>Vehicles are detected in your browser. Speed is shown only for the sample clip and the live cameras, where it is a rough estimate from lane markings and the size of cars. It is not proof of an offence.</p>
            <p>Camera and tab access is asked for only when you choose that source.</p>
            <a className="vg-secondary" href="https://github.com/Syed-Nazeer-07/VisionGuard" target="_blank" rel="noopener noreferrer">Project documentation and support</a>
          </div>}
          {section==='security' && <>
            <div className="flex items-center gap-2 text-xs leading-5 text-slate-500">
              <KeyRound size={16}/> Update the password for your currently signed-in account.
            </div>
            <AuthField id="settings-new-password" label="New password" type="password" icon={LockKeyhole}
              value={newPassword} autoComplete="new-password" onChange={event => setNewPassword(event.target.value)}
              hint="Use at least 8 characters."/>
            <AuthField id="settings-confirm-password" label="Confirm password" type="password" icon={LockKeyhole}
              value={confirmPassword} autoComplete="new-password" onChange={event => setConfirmPassword(event.target.value)}/>
            <Link to="/forgot-password" className="vg-text-link">
              Use email password recovery instead
            </Link>
          </>}
          {feedback && <div role={feedback.ok?'status':'alert'}
            className={'flex items-start gap-2 rounded-lg border p-3 text-sm '+
              (feedback.ok?'border-emerald-200 bg-emerald-50 text-emerald-800':'border-amber-200 bg-amber-50 text-amber-900')}>
            {feedback.ok && <CheckCircle2 size={18} className="shrink-0"/>}
            <span>{feedback.text}</span>
          </div>}
          {section !== 'storage' && section !== 'about' && section !== 'appearance' && <div className="vg-settings-save flex justify-end border-t border-slate-100 pt-5">
            <button type="button" onClick={() => void save()} disabled={saving || !user}
              className="vg-primary"><Save size={16}/>{saving?'Saving…':section==='security'?'Update password':'Save changes'}</button>
          </div>}
        </div>
      </section>
    </div>
  </div>;
}
