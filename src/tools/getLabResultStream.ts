import { z } from 'zod';
import { loadPack } from '../dataModel/pack.ts';
import { packLabel } from '../dataModel/eventTypes.ts';
import { residualStream, routeLabResults } from '../dataModel/labResultThemes.ts';

export const getLabResultStreamInput = {
  codedStream: z.string().min(1).describe(
    'The coded stream of the results\' specimen (the residual one): "body-blood-coded", "body-urine-coded", ' +
    '"body-csf-coded", "body-semen-coded", "body-stool-coded" or "body-other-coded"; the specimen alone ("blood", ' +
    '"urine", "csf", "semen", "stool", "other") also works.'
  ),
  loincCodes: z.array(z.string().min(1)).min(1).max(100).describe(
    'The LOINC codes of the results, one or several (e.g. ["20447-9", "11253-2"]): printed on the report or verified, ' +
    'never guessed.'
  )
};

export async function getLabResultStreamHandler (
  { codedStream, loincCodes }: { codedStream: string; loincCodes: string[] }
): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
  const pack = await loadPack();
  const table = pack.labResultThemes;
  if (table == null) {
    return {
      content: [{
        type: 'text',
        text: `The loaded data model (${packLabel(pack)}) has no labResultThemes table: it came with data-model 4.91.0, ` +
          'so this tool cannot say which coded stream a result goes to. Write a coded result on its specimen\'s coded ' +
          'stream as this model defines it (get_item, BLOOD-CHEMISTRY.md).'
      }]
    };
  }
  const residual = residualStream(table, codedStream);
  const codes = [...new Set(loincCodes.map((c) => c.trim()))];
  const routes = routeLabResults(pack, table, residual, codes);
  const byTheme = table.streams[residual];
  const unlisted = routes.some((r) => r.theme == null && r.item == null);
  const ruleStream = (theme: string): string => byTheme[theme] ?? `${residual}, which has no ${theme} stream`;
  return {
    content: [{
      type: 'text',
      text: `Coded stream of each lab result on ${residual} (lab-result/coded-v1), from the labResultThemes table of ` +
        `${packLabel(pack)}:\n` +
        routes.map((r) => `- ${r.code} → ${r.stream}: ${r.why}`).join('\n') +
        (unlisted
          ? '\nA code the table does not list goes to the residual stream unless its LOINC class gives it a theme: ' +
            `class MICRO, ABXBACT or their panels → infection (${ruleStream('infection')}); DRUG/TOX, its panel or ` +
            `DRUGDOSE → drugs (${ruleStream('drugs')}); any other class → infection when the component names an ` +
            'infectious agent; never immunity. Offer report_missing_item for such a code, so that the table gains it.'
          : '') +
        '\nA theme stream the access does not reach: keep the result aside and tell the person, never the residual ' +
        'stream (BLOOD-CHEMISTRY.md § Which coded stream).'
    }, {
      type: 'text',
      text: '```json\n' + JSON.stringify(routes, null, 2) + '\n```'
    }]
  };
}
