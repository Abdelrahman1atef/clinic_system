import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, CalendarDays, Inbox, Search, Stethoscope, UserPlus, Users, Wallet } from 'lucide-react';
import {
  Alert,
  Avatar,
  AvatarCell,
  Badge,
  BarChart,
  Button,
  Card,
  Checkbox,
  Chip,
  Combobox,
  ChipListInput,
  StepBar,
  DetailCard,
  DetailRow,
  EmptyState,
  FilePicker,
  FileTrigger,
  FilterBar,
  FilterBarItem,
  FormField,
  IconWrapper,
  Input,
  Modal,
  PageHeader,
  Pagination,
  PersonFigure,
  Popover,
  ProgressBar,
  SegmentedControl,
  Select,
  Skeleton,
  StatCard,
  StatsGrid,
  Table,
  TableActions,
  TableBody,
  TableCard,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeaderCell,
  TableRow,
  TabPanel,
  Tabs,
  Textarea,
  TimeField,
  Timeline,
  TimelineItem,
  ThemeChoiceControl,
  Toggle,
  useToast,
  type ThemeChoice,
  type BadgeVariant,
  type IconWrapperVariant,
  type ToastVariant,
} from '../../components/ui';

/**
 * Developer gallery (route /dev/gallery, behind authentication, not linked from
 * navigation). Every kit primitive in every variant, so visual review happens
 * here in both languages. Headings and captions are identifiers, not prose —
 * the design-system guard forbids hard-coded English sentences in pages.
 */

// One entry per component file in components/ui (gallery.test asserts coverage).
export const COMPONENTS = [
  'Button', 'Input', 'Select', 'Textarea', 'Toggle', 'Checkbox', 'FormField', 'Alert', 'Badge', 'IconWrapper', 'Card',
  'StatCard', 'StatsGrid', 'PageHeader', 'Table', 'TableHead', 'TableBody', 'TableRow', 'TableHeaderCell', 'TableCell',
  'AvatarCell', 'TableActions', 'TableEmpty', 'TableCard', 'FilterBar', 'FilterBarItem', 'Modal', 'Pagination', 'Avatar',
  'Timeline', 'TimelineItem', 'DetailCard', 'DetailRow', 'ToastProvider', 'useToast', 'EmptyState', 'Skeleton',
  'FilePicker', 'SegmentedControl', 'Chip', 'FileTrigger', 'TimeField', 'Combobox', 'ChipListInput', 'StepBar',
  'Tabs', 'TabPanel', 'Popover', 'BarChart', 'ProgressBar', 'ThemeChoiceControl', 'PersonFigure',
] as const;

const GALLERY_TABS = ['overview', 'plans', 'chart', 'documents', 'timeline'] as const;
type GalleryTab = (typeof GALLERY_TABS)[number];

const BADGES: BadgeVariant[] = ['success', 'warning', 'info', 'danger', 'primary', 'secondary', 'neutral'];
const ICONS: IconWrapperVariant[] = ['primary', 'blue', 'amber', 'green', 'neutral'];
const TOASTS: ToastVariant[] = ['success', 'error', 'info', 'warning'];

// 025 research R15: a week of figures for the BarChart examples (labels are dates — identifiers, not prose).
const GALLERY_WEEK = ['2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08'];
const GALLERY_DONE = [12, 9, 14, 0, 11];
const GALLERY_NO_SHOW = [1, 2, 0, 0, 3];
const GALLERY_SOURCES = [['social_media', 6], ['referral', 4], ['walk_in', 2], ['not_recorded', 5]] as const;

const GALLERY_CODES = ['K02.1', 'K02.52', 'K04.0', 'K05.31', 'K08.1'];
const loadGalleryCodes = async (q: string) => GALLERY_CODES.filter((c) => c.toLowerCase().includes(q.toLowerCase()));

const Section = ({ name, children }: { name: string; children: ReactNode }) => (
  <Card className="mb-ds-5" id={name.toLowerCase()}>
    <h2 className="mb-ds-4 text-h3">
      <code>{name}</code>
    </h2>
    <div className="flex flex-col gap-ds-4">{children}</div>
  </Card>
);

/** 030 (FR-023): the primitives most touched by the theme, drawn in one theme regardless of the page's. */
const ThemeSample = ({ theme, title }: { theme: 'light' | 'dark'; title: string }) => (
  <div data-theme={theme} data-testid={`gallery-theme-${theme}`} className="flex flex-col gap-ds-3 rounded-lg border border-border bg-bg p-ds-4 text-text">
    <h3 className="text-h3">{title}</h3>
    <div className="flex flex-wrap gap-ds-2">
      <Button size="sm">primary</Button>
      <Button size="sm" variant="secondary">secondary</Button>
      <Button size="sm" variant="danger">danger</Button>
      <Button size="sm" variant="ghost">ghost</Button>
    </div>
    <div className="flex flex-wrap gap-ds-2">
      {BADGES.map((variant) => (
        <Badge key={variant} variant={variant}>
          {variant}
        </Badge>
      ))}
    </div>
    <Card className="flex flex-col gap-ds-3">
      <Input name={`g-theme-input-${theme}`} label="Input" placeholder="placeholder" />
      <Checkbox name={`g-theme-check-${theme}`} label="Checkbox" checked onChange={() => {}} />
      <Toggle name={`g-theme-toggle-${theme}`} label="Toggle" checked={false} onChange={() => {}} />
      <p className="text-sm text-text-secondary">text-secondary</p>
      <p className="text-sm text-text-faint">text-faint</p>
    </Card>
    <Alert variant="warning">warning</Alert>
  </div>
);

const Row = ({ caption, children }: { caption: string; children: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-ds-3">
    <code className="min-w-[110px] text-[12px] text-text-faint">{caption}</code>
    {children}
  </div>
);

export default function Gallery() {
  const { t } = useTranslation();
  const toast = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  const [page, setPage] = useState(3);
  const [chipList, setChipList] = useState<string[]>(['Penicillin']);
  const [toggled, setToggled] = useState(false);
  const [severity, setSeverity] = useState<string | null>('moderate');
  const [chipOn, setChipOn] = useState(true);
  const [time, setTime] = useState('13:05');
  const [tab, setTab] = useState<GalleryTab>('overview');
  const [sheetSide, setSheetSide] = useState<'start' | 'end' | null>(null);
  const [popover, setPopover] = useState<'bottom' | 'end' | null>(null);
  const popoverBottom = useRef<HTMLButtonElement>(null);
  const popoverEnd = useRef<HTMLButtonElement>(null);
  const popoverAnchors = { bottom: popoverBottom, end: popoverEnd };
  const firstField = useRef<HTMLInputElement>(null);
  // 030 (FR-023): the whole gallery can be previewed in either theme without changing the user's own choice.
  const [preview, setPreview] = useState<'light' | 'dark'>('light');
  const [themeChoice, setThemeChoice] = useState<ThemeChoice>('system');

  return (
    <div data-theme={preview} data-testid="gallery-preview" className="rounded-lg bg-bg p-ds-3 text-text">
      <PageHeader title={t('gallery.title')} subtitle={t('gallery.subtitle')} icon={<Stethoscope />} />

      <Section name="ThemeChoiceControl">
        <Row caption="preview">
          <SegmentedControl
            name="g-theme-preview"
            aria-label="preview"
            options={[
              { value: 'light', label: t('gallery.theme_light') },
              { value: 'dark', label: t('gallery.theme_dark') },
            ]}
            value={preview}
            onChange={(value) => value && setPreview(value as 'light' | 'dark')}
          />
        </Row>
        <Row caption="control">
          <ThemeChoiceControl value={themeChoice} onChange={setThemeChoice} showLabel />
        </Row>
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <ThemeSample theme="light" title={t('gallery.theme_light')} />
          <ThemeSample theme="dark" title={t('gallery.theme_dark')} />
        </div>
      </Section>

      <Section name="Button">
        <Row caption="variant">
          <Button>primary</Button>
          <Button variant="secondary">secondary</Button>
          <Button variant="danger">danger</Button>
          <Button variant="ghost">ghost</Button>
        </Row>
        <Row caption="size / state">
          <Button size="sm">sm</Button>
          <Button isLoading>isLoading</Button>
          <Button disabled>disabled</Button>
          <Button iconOnly aria-label="iconOnly" variant="secondary">
            <Bell className="h-4 w-4" />
          </Button>
          <Button iconOnly size="sm" aria-label="iconOnly sm" variant="ghost">
            <Search className="h-4 w-4" />
          </Button>
        </Row>
      </Section>

      <Section name="Input">
        <Row caption="default">
          <Input name="g-input" label={t('login.email')} placeholder="name@clinic.com" ref={firstField} />
        </Row>
        <Row caption="required / hint">
          <Input name="g-input-hint" label={t('add_patient.phone')} required hint="+966…" />
        </Row>
        <Row caption="error">
          <Input name="g-input-error" label={t('add_patient.phone')} error={t('errors.validation_failed')} defaultValue="abc" />
        </Row>
      </Section>

      <Section name="Select">
        <Row caption="default">
          <Select
            name="g-select"
            label={t('add_patient.gender')}
            options={[
              { value: 'male', label: t('add_patient.male') },
              { value: 'female', label: t('add_patient.female') },
            ]}
            defaultValue="male"
          />
        </Row>
        <Row caption="placeholder / error">
          <Select name="g-select-error" placeholder="—" options={[{ value: 'a', label: 'A' }]} defaultValue="" error={t('errors.validation_failed')} />
        </Row>
      </Section>

      <Section name="Textarea">
        <Textarea name="g-textarea" label={t('appointments.notes')} hint="…" />
      </Section>

      <Section name="FilePicker">
        <FilePicker name="g-file-picker" label={t('ui.file_picker.choose')} onFiles={() => undefined} multiple />
      </Section>

      <Section name="SegmentedControl">
        <Row caption="single">
          <SegmentedControl
            name="g-segmented"
            label={t('dental.condition_dialog.severity')}
            options={(['mild', 'moderate', 'severe'] as const).map((v) => ({ value: v, label: t(`dental.condition_severity.${v}`) }))}
            value={severity}
            onChange={setSeverity}
            allowDeselect
          />
        </Row>
        <Row caption="disabled">
          <SegmentedControl name="g-segmented-off" aria-label="disabled" options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} value="a" onChange={() => {}} disabled />
        </Row>
      </Section>

      <Section name="StepBar">
        <Row caption="steps / done / current">
          <StepBar
            label={t('encounter.steps.label')}
            steps={(['complaint', 'findings', 'chart', 'procedures', 'plan', 'summary'] as const).map((id, i) => ({ id, label: t(`encounter.steps.${id}`), done: i < 2 }))}
            current="chart"
            onSelect={() => undefined}
          />
        </Row>
      </Section>

      <Section name="Tabs">
        <Row caption="count / disabled">
          <div className="w-full">
            <Tabs
              id="g-tabs"
              label={t('patient_profile.sections')}
              items={GALLERY_TABS.map((id, i) => ({ id, label: t(`patient_profile.section_${id}`), count: i === 1 ? 2 : undefined, disabled: id === 'documents' }))}
              value={tab}
              onChange={setTab}
            />
            {GALLERY_TABS.map((id) => (
              <TabPanel key={id} tabsId="g-tabs" id={id} active={tab === id} className="pt-ds-4 text-md text-text-secondary">
                {t(`patient_profile.section_${id}`)}
              </TabPanel>
            ))}
          </div>
        </Row>
      </Section>

      <Section name="Popover">
        <Row caption="bottom / end">
          {(['bottom', 'end'] as const).map((placement) => (
            <Button key={placement} ref={popoverAnchors[placement]} variant="secondary" aria-expanded={popover === placement} onClick={() => setPopover((p) => (p === placement ? null : placement))}>
              {placement}
            </Button>
          ))}
          {popover && (
            <Popover open onClose={() => setPopover(null)} anchor={popoverAnchors[popover]} placement={popover} label={t('patient_profile.quick_actions')}>
              <div className="flex flex-col items-stretch gap-ds-1">
                <Button variant="ghost" size="sm" onClick={() => setPopover(null)}>
                  {t('patient_profile.book_appointment')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setPopover(null)}>
                  {t('patient_profile.upload_document')}
                </Button>
              </div>
            </Popover>
          )}
        </Row>
      </Section>

      <Section name="TimeField">
        <Row caption="value / error / disabled">
          <TimeField name="g-time" label={t('hours.start')} value={time} onChange={setTime} hint={time || '—'} />
          <TimeField name="g-time-err" label={t('hours.end')} value="" onChange={() => {}} error={t('common.required_field')} required />
          <TimeField name="g-time-off" label={t('hours.break_start')} value="09:00" onChange={() => {}} disabled />
        </Row>
      </Section>

      <Section name="Combobox">
        <Row caption="most used / footer">
          <div className="w-full max-w-[360px]">
            <Combobox
              name="g-combobox"
              label={t('encounter.findings.search_label')}
              placeholder={t('encounter.findings.search_placeholder')}
              minChars={0}
              loadOptions={loadGalleryCodes}
              getKey={(c) => c}
              renderOption={(c) => <Badge variant="neutral">{c}</Badge>}
              onSelect={() => undefined}
              footer={(q) => ({ label: t('encounter.findings.add_free_text', { text: q }), onSelect: () => undefined })}
            />
          </div>
        </Row>
        <Row caption="disabled">
          <div className="w-full max-w-[360px]">
            <Combobox name="g-combobox-off" label={t('encounter.findings.search_label')} loadOptions={loadGalleryCodes} getKey={(c) => c} renderOption={(c) => c} onSelect={() => undefined} disabled />
          </div>
        </Row>
      </Section>

      <Section name="ChipListInput">
        <Row caption="pick or type, chips remove on click">
          <div className="w-full max-w-[360px]">
            <ChipListInput name="g-chip-list" label={t('add_patient.allergies')} hint={t('add_patient.list_hint')} value={chipList} onChange={setChipList} options={['Penicillin', 'Latex', 'Nuts', 'Aspirin']} />
          </div>
        </Row>
      </Section>

      <Section name="Chip">
        <Row caption="toggle">
          <Chip pressed={chipOn} onClick={() => setChipOn((v) => !v)}>{t('common.active')}</Chip>
        </Row>
        <Row caption="action">
          <Chip>+1</Chip>
        </Row>
      </Section>

      <Section name="FileTrigger">
        <FileTrigger name="g-file-trigger" onFiles={() => undefined} multiple>
          {t('ui.file_picker.choose')}
        </FileTrigger>
      </Section>

      <Section name="Toggle">
        <Row caption="checked">
          <Toggle checked={toggled} onChange={setToggled} label={t('common.is_provider_label')} />
        </Row>
        <Row caption="disabled">
          <Toggle checked disabled onChange={() => {}} label={t('common.active')} />
        </Row>
      </Section>

      <Section name="Checkbox">
        <Row caption="state">
          <Checkbox label={t('common.yes')} checked={toggled} onChange={(e) => setToggled(e.target.checked)} />
          <Checkbox label={t('common.no')} hint={t('gallery.subtitle')} defaultChecked disabled />
        </Row>
      </Section>

      <Section name="FormField">
        <FormField label={t('common.status')} hint="hint" error={t('errors.validation_failed')} htmlFor="g-custom">
          <Badge variant="info">custom control</Badge>
        </FormField>
      </Section>

      <Section name="Alert">
        <Alert variant="error">error</Alert>
        <Alert variant="success">success</Alert>
        <Alert variant="info">info</Alert>
        <Alert variant="warning" onDismiss={() => {}}>
          warning + onDismiss
        </Alert>
      </Section>

      <Section name="Badge">
        <Row caption="variant">
          {BADGES.map((v) => (
            <Badge key={v} variant={v}>
              {v}
            </Badge>
          ))}
        </Row>
        <Row caption="lg">
          <Badge variant="primary" size="lg">
            lg
          </Badge>
        </Row>
      </Section>

      <Section name="IconWrapper">
        <Row caption="variant">
          {ICONS.map((v) => (
            <IconWrapper key={v} variant={v} label={v}>
              <Users />
            </IconWrapper>
          ))}
        </Row>
        <Row caption="sm">
          <IconWrapper size="sm" label="sm">
            <Users />
          </IconWrapper>
        </Row>
      </Section>

      <Section name="Card">
        <Card title={t('common.settings')} actions={<Button size="sm" variant="secondary">{t('common.edit')}</Button>}>
          <p className="text-md text-text-secondary">…</p>
        </Card>
      </Section>

      <Section name="StatCard">
        <StatsGrid>
          <StatCard label={t('dashboard.today_appointments')} value={12} icon={<CalendarDays />} />
          <StatCard label={t('dashboard.new_patients')} value={3} icon={<UserPlus />} iconVariant="green" hint={t('reports.empty')} />
          <StatCard label={t('dashboard.checked_in')} value={5} icon={<Users />} iconVariant="amber" />
          <StatCard label={t('dashboard.today_revenue')} value="1,250" icon={<Wallet />} iconVariant="blue" />
        </StatsGrid>
      </Section>

      <Section name="BarChart">
        <Row caption="one series">
          <BarChart
            className="w-full"
            ariaLabel={t('dashboard.stats.done')}
            series={[{ name: t('dashboard.stats.done'), token: 'chart-1' }]}
            data={GALLERY_WEEK.map((day, i) => ({ key: day, label: day.slice(5), values: [GALLERY_DONE[i]] }))}
            format={(value) => String(value)}
          />
        </Row>
        <Row caption="two series">
          <BarChart
            className="w-full"
            ariaLabel={`${t('dashboard.stats.done')} · ${t('dashboard.stats.no_show')}`}
            series={[
              { name: t('dashboard.stats.done'), token: 'chart-1' },
              { name: t('dashboard.stats.no_show'), token: 'chart-3' },
            ]}
            data={GALLERY_WEEK.map((day, i) => ({ key: day, label: day.slice(5), values: [GALLERY_DONE[i], GALLERY_NO_SHOW[i]] }))}
            format={(value) => String(value)}
          />
        </Row>
        <Row caption="horizontal">
          <BarChart
            className="w-full"
            orientation="horizontal"
            ariaLabel={t('reports.patients.acquisition')}
            series={[{ name: t('reports.patients.registered'), token: 'chart-2' }]}
            data={GALLERY_SOURCES.map(([source, count]) => ({ key: source, label: t(`reports.sources.${source}`), values: [count] }))}
            format={(value) => String(value)}
          />
        </Row>
        <Row caption="empty">
          <BarChart className="w-full" ariaLabel="empty" series={[{ name: t('dashboard.stats.done'), token: 'chart-1' }]} data={[]} format={String} />
        </Row>
      </Section>

      <Section name="ProgressBar">
        <Row caption="default">
          <ProgressBar value={70} label="70 / 100" className="max-w-sm" />
        </Row>
        <Row caption="clamped">
          <ProgressBar value={140} max={100} label="100 / 100" className="max-w-sm" />
        </Row>
      </Section>

      <Section name="PageHeader">
        <PageHeader title={t('patients.title')} subtitle="subtitle" icon={<Users />} actions={<Button>{t('patients.add_patient')}</Button>} className="mb-0" />
      </Section>

      <Section name="Table">
        <TableCard title={t('patients.title')} actions={<Badge variant="secondary">3</Badge>} footer={<Pagination page={page} pageCount={12} onChange={setPage} />}>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('patients.name')}</TableHeaderCell>
                <TableHeaderCell>{t('common.status')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              <TableRow>
                <TableCell>
                  <AvatarCell name="Sara Ali" sub="+966 50 000 0001" />
                </TableCell>
                <TableCell>
                  <Badge variant="success">{t('common.active')}</Badge>
                </TableCell>
                <TableCell align="end">
                  <TableActions>
                    <Button variant="ghost" size="sm">
                      {t('common.view')}
                    </Button>
                  </TableActions>
                </TableCell>
              </TableRow>
              <TableEmpty message={t('common.no_results')} colSpan={3} icon={<Inbox />} />
            </TableBody>
          </Table>
        </TableCard>
      </Section>

      <Section name="FilterBar">
        <FilterBar>
          <FilterBarItem grow>
            <Input name="g-filter" type="search" placeholder={t('patients.search_placeholder')} aria-label={t('common.search')} />
          </FilterBarItem>
          <FilterBarItem>
            <Select name="g-filter-status" options={[{ value: 'active', label: t('common.active') }]} defaultValue="active" aria-label={t('common.status')} />
          </FilterBarItem>
          <Button variant="secondary">{t('common.search')}</Button>
        </FilterBar>
      </Section>

      <Section name="Modal">
        <Row caption="open">
          <Button variant="secondary" onClick={() => setModalOpen(true)}>
            {t('users.add_user')}
          </Button>
        </Row>
        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title={t('users.add_user_title')}
          footer={
            <>
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button onClick={() => setModalOpen(false)}>{t('common.save')}</Button>
            </>
          }
        >
          <Input name="g-modal-input" label={t('users.first_name')} />
        </Modal>
        <Row caption="sheet end / start">
          <Button variant="secondary" onClick={() => setSheetSide('end')}>
            end
          </Button>
          <Button variant="secondary" onClick={() => setSheetSide('start')}>
            start
          </Button>
        </Row>
        <Modal
          open={sheetSide !== null}
          onClose={() => setSheetSide(null)}
          title={t('patient_profile.timeline')}
          variant="sheet"
          side={sheetSide ?? 'end'}
          footer={<Button onClick={() => setSheetSide(null)}>{t('common.close')}</Button>}
        >
          <Timeline>
            <TimelineItem marker="success" date="2026-09-20" title="completed" />
            <TimelineItem marker="info" date="2026-09-21" title="scheduled" />
          </Timeline>
        </Modal>
      </Section>

      <Section name="Pagination">
        <Pagination page={page} pageCount={12} onChange={setPage} />
      </Section>

      <Section name="Avatar">
        <Row caption="size">
          <Avatar name="Sara Ali" size="sm" />
          <Avatar name="Sara Ali" size="md" />
          <Avatar name="Sara Ali" size="lg" />
          <Avatar name="Sara Ali" size="xl" shape="rounded" />
        </Row>
        {/* 048 (MVP v1.46 §7 rule 12): a male / female patient without a photo shows the figure; other → initials. */}
        <Row caption="gender">
          <Avatar name="Omar Ali" size="md" gender="male" />
          <Avatar name="Sara Ali" size="md" gender="female" />
          <Avatar name="Sami Noor" size="md" gender="other" />
          <Avatar name="Omar Ali" size="lg" gender="male" />
          <Avatar name="Sara Ali" size="lg" gender="female" />
        </Row>
      </Section>

      <Section name="PersonFigure">
        <Row caption="gender">
          <span className="inline-flex items-center gap-ds-1 text-primary">
            <PersonFigure gender="male" className="h-5 w-5" />
            <PersonFigure gender="female" className="h-5 w-5" />
          </span>
          <SegmentedControl
            name="g-gender"
            label={t('add_patient.gender')}
            value={null}
            onChange={() => {}}
            options={(['male', 'female'] as const).map((g) => ({ value: g, label: t(`add_patient.${g}`), icon: <PersonFigure gender={g} className="h-5 w-5" /> }))}
          />
        </Row>
      </Section>

      <Section name="Timeline">
        <Timeline>
          <TimelineItem marker="success" date="2026-09-20" title="completed">
            09:00 – 09:30
          </TimelineItem>
          <TimelineItem marker="info" date="2026-09-21" title="scheduled" />
          <TimelineItem marker="warning" date="2026-09-22" title="checked_in" />
          <TimelineItem marker="danger" date="2026-09-23" title="cancelled" />
        </Timeline>
      </Section>

      <Section name="DetailCard">
        <DetailCard title={t('patient_profile.timeline')} actions={<Badge variant="primary">P-00001</Badge>}>
          <DetailRow label={t('add_patient.phone')} value="+966 50 000 0001" />
          <DetailRow label={t('add_patient.email')} value="sara@example.com" />
          <DetailRow label={t('patient_profile.tags')} value={<Badge>VIP</Badge>} full />
        </DetailCard>
      </Section>

      <Section name="Toast">
        <Row caption="variant">
          {TOASTS.map((v) => (
            <Button key={v} variant="secondary" size="sm" onClick={() => toast.show({ variant: v, message: `${v}` })}>
              {v}
            </Button>
          ))}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              for (let i = 1; i <= 7; i++) toast.show({ variant: 'info', message: `#${i}` });
            }}
          >
            ×7
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              toast.show({ variant: 'success', message: t('gallery.toast_action_message'), duration: 10000, action: { label: t('gallery.toast_action'), onClick: () => undefined } })
            }
          >
            {t('gallery.toast_action')}
          </Button>
        </Row>
      </Section>

      <Section name="EmptyState">
        <EmptyState icon={<Inbox />} title={t('patients.no_patients')} description={t('reports.empty')} action={<Button>{t('patients.add_patient')}</Button>} />
      </Section>

      <Section name="Skeleton">
        <Row caption="variant">
          <Skeleton variant="circle" />
          <Skeleton variant="text" className="w-48" />
          <Skeleton variant="block" className="w-64" />
        </Row>
      </Section>
    </div>
  );
}
