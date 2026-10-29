/**
 * 027 (FR-040, T027): every translation key the kit itself reads. An app that renders the kit must define each of these
 * in both `en` and `ar` (`checkKitKeys` in the test-kit fails the app's build otherwise).
 */
export const KIT_I18N_KEYS = [
  'common.close',
  'common.dismiss',
  'common.first_page',
  'common.last_page',
  'common.next',
  'common.previous',
  'common.page_of',
  'common.hour',
  'common.minute',
  'common.period',
  'common.am',
  'common.pm',
  'common.required_field',
  'chip_list.add',
  'chip_list.remove',
  'combobox.loading',
  'combobox.no_results',
  'combobox.results',
  'stepbar.completed',
  'theme.label',
  'theme.light',
  'theme.dark',
  'theme.system',
  'ui.bar_chart.empty',
  'ui.input.show_password',
  'ui.input.hide_password',
  'ui.file_picker.choose',
  'ui.file_picker.drop_here',
  'ui.modal.discard_message',
  'ui.modal.keep_editing',
  'ui.modal.discard',
] as const;

export type KitI18nKey = (typeof KIT_I18N_KEYS)[number];
