import {
  expect as baseExpect,
  test,
  type Page,
  type Route,
} from '@playwright/test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

// The content panel (/admin) works on GitHub, so these tests answer for it:
// main has the test content, a pull request opened by the panel changes the
// About text, and the branches and pull requests a test opens are kept, so
// the panel finds them again.

test.skip(({ isMobile }) => isMobile, 'O painel é usado no computador.');

// Decap is a heavy page, and the tests share the machine.
test.describe.configure({ timeout: 60_000 });
const expect = baseExpect.configure({ timeout: 15_000 });

const repo = '/repos/brgarcias/new-portfolio';
const contentDir = path.join(process.cwd(), 'tests/fixtures/content');
const branch = 'cms/site/about';
const title = 'chore(conteúdo): atualiza "about" em Textos do site';
const preview = 'https://deploy-preview-31--brgarcias-portfolio.netlify.app';

type Write = { method: string; path: string; body: unknown };
type CommitInput = {
  branch: { repositoryNameWithOwner: string; branchName: string };
  expectedHeadOid: string;
  message: { headline: string; body?: string };
  fileChanges: {
    additions: { path: string; contents: string }[];
    deletions: { path: string }[];
  };
};
type Checks = 'pending' | 'green' | 'failure';
type ChangedFile = { filename: string; status: string; sha: string };
type Pull = {
  number: number;
  title: string;
  body: string;
  branch: string;
  head: string;
  labels: string[];
  // What the branch changes on main.
  files: ChangedFile[];
  state: 'open' | 'closed' | 'merged';
  // Its own checks, when they are not github.checks.
  checks?: Checks;
  // Opened from a fork, by someone who cannot write to the repository.
  fork?: boolean;
};

async function fakeGitHub(page: Page) {
  const blobs = new Map<string, string>();
  const blob = (text: string) => {
    const sha = `blob${blobs.size}`;
    blobs.set(sha, text);
    return sha;
  };
  const about = readFileSync(path.join(contentDir, 'site/about.json'), 'utf8');
  const github = {
    checks: 'pending' as Checks,
    behind: false,
    conflict: false,
    refuseMerge: false,
    merged: false,
    commits: 0,
    head: 'head1',
    file: blob(about.replace('Technologies & tools', 'Technologies and tools')),
    // The branches and the pull requests the test opened, numbered from 32.
    branches: new Map<string, { head: string; files: ChangedFile[] }>(),
    pulls: [] as Pull[],
    // The files of the media library.
    media: [] as string[],
    // Whether the tests' copy of the content, in tests/fixtures/content, has
    // the same entries. It does not for an entry created after it was made,
    // and null is a folder GitHub fails to read.
    copy: true as boolean | null,
    // More files of content/, by path under it, with their text.
    extra: {} as Record<string, string>,
    // A request that fails, such as "POST pulls", and one that takes a while.
    fail: '',
    slow: '',
    // Requests that change the repository.
    writes: [] as Write[],
  };

  // The pull request of the About text, there until it is merged.
  const aboutPull = (): Pull => ({
    number: 31,
    title,
    body: '',
    branch,
    head: github.head,
    labels: ['decap-cms/pending_publish'],
    files: [
      {
        filename: 'content/site/about.json',
        status: 'modified',
        sha: github.file,
      },
    ],
    state: github.merged ? 'merged' : 'open',
  });
  const everyPull = () => [aboutPull(), ...github.pulls];
  const openPulls = (head?: string | null) =>
    everyPull().filter(
      (pull) => pull.state === 'open' && (!head || pull.branch === head),
    );

  // A pull request as the REST API gives it.
  const rest = (pull: Pull) => ({
    number: pull.number,
    title: pull.title,
    body: pull.body,
    state: pull.state === 'open' ? 'open' : 'closed',
    html_url: `https://github.com/brgarcias/new-portfolio/pull/${pull.number}`,
    head: {
      ref: pull.branch,
      sha: pull.head,
      repo: { fork: Boolean(pull.fork) },
    },
    base: { ref: 'main', sha: 'main1', repo: { fork: false } },
    labels: pull.labels.map((name, id) => ({ id: id + 1, name })),
    user: { login: 'brgarcias' },
    updated_at: '2026-10-24T17:39:31Z',
  });

  // And as the panel's status query reads it.
  const status = (pull: Pull) => {
    const checks = pull.checks ?? github.checks;
    const done = checks !== 'pending';
    const quality = checks === 'green' ? 'SUCCESS' : 'FAILURE';
    let mergeStateStatus = 'BLOCKED';
    if (github.conflict) mergeStateStatus = 'DIRTY';
    else if (github.behind) mergeStateStatus = 'BEHIND';
    else if (checks === 'green') mergeStateStatus = 'CLEAN';
    return {
      number: pull.number,
      title: pull.title,
      url: `https://github.com/brgarcias/new-portfolio/pull/${pull.number}`,
      headRefName: pull.branch,
      headRefOid: pull.head,
      isCrossRepository: Boolean(pull.fork),
      mergeStateStatus,
      commits: {
        nodes: [
          {
            commit: {
              statusCheckRollup: {
                contexts: {
                  nodes: [
                    {
                      __typename: 'CheckRun',
                      name: 'quality',
                      status: done ? 'COMPLETED' : 'IN_PROGRESS',
                      conclusion: done ? quality : null,
                      detailsUrl:
                        'https://github.com/brgarcias/new-portfolio/actions/runs/1',
                    },
                    {
                      __typename: 'CheckRun',
                      name: 'Pages changed - brgarcias-portfolio',
                      status: 'COMPLETED',
                      conclusion: 'NEUTRAL',
                      detailsUrl: 'https://app.netlify.com/',
                    },
                    {
                      __typename: 'StatusContext',
                      context: 'netlify/brgarcias-portfolio/deploy-preview',
                      state: 'SUCCESS',
                      targetUrl: `https://deploy-preview-${pull.number}--brgarcias-portfolio.netlify.app`,
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    };
  };

  // A folder of content as the panel's query reads it: its folders, and the
  // text of each file in them.
  const tree = (dir: string) => ({
    entries: readdirSync(dir).map((folder) => ({
      name: folder,
      object: {
        entries: readdirSync(path.join(dir, folder)).map((name) => ({
          name,
          object: { text: readFileSync(path.join(dir, folder, name), 'utf8') },
        })),
      },
    })),
  });

  // The content, with the files a test added to it.
  const withExtra = (content: ReturnType<typeof tree> | null) => {
    for (const [file, text] of Object.entries(github.extra)) {
      const [folder, name] = file.split('/');
      content?.entries
        .find((entry) => entry.name === folder)
        ?.object.entries.push({ name, object: { text } });
    }
    return content;
  };

  async function handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = decodeURIComponent(url.pathname);
    const method = request.method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, json: body });

    if (pathname === '/graphql') {
      const { query, variables } = request.postDataJSON();
      if (query.includes('createCommitOnBranch')) {
        const input = variables.input as CommitInput;
        github.writes.push({
          method,
          path: 'createCommitOnBranch',
          body: input,
        });
        if (github.fail === 'POST createCommitOnBranch') {
          return json({ errors: [{ message: 'Something went wrong.' }] });
        }
        const files = [
          ...input.fileChanges.additions.map((file) => ({
            filename: file.path,
            status: 'modified',
            sha: blob(Buffer.from(file.contents, 'base64').toString()),
          })),
          ...input.fileChanges.deletions.map((file) => ({
            filename: file.path,
            status: 'removed',
            sha: 'removed',
          })),
        ];
        github.commits += 1;
        const oid = `head${github.commits + 1}`;
        const name = input.branch.branchName;
        if (name === branch) {
          github.file = files[0].sha;
          github.head = oid;
        } else {
          const created = github.branches.get(name);
          if (created?.head !== input.expectedHeadOid) {
            return json({
              errors: [{ message: `No branch "${name}" at that commit.` }],
            });
          }
          created.head = oid;
          created.files = files;
          for (const pull of openPulls(name)) {
            pull.head = oid;
            pull.files = files;
          }
        }
        return json({ data: { createCommitOnBranch: { commit: { oid } } } });
      }
      // What the content names, and which of an entry's images exist. The
      // images are the ones in public/, as on main.
      if (query.includes('fragment files')) {
        const asked = variables as Record<string, string>;
        const folders = {
          content: 'main:content',
          copy: 'main:tests/fixtures/content',
        };
        const read = (folder: keyof typeof folders) =>
          asked[folder] === folders[folder] ? tree(contentDir) : null;
        // The copy may lack the entry, or be a folder GitHub fails to read.
        let copy = read('copy');
        if (github.copy === false) copy = { entries: [] };
        if (github.copy === null) copy = null;
        const images = Object.entries(asked)
          .filter(([alias]) => alias.startsWith('image'))
          .map(([alias, expression]) => [
            alias,
            existsSync(
              path.join(process.cwd(), expression.replace(/^main:/, '')),
            )
              ? { oid: `oid-${alias}` }
              : null,
          ]);
        return json({
          data: {
            repository: {
              content: withExtra(read('content')),
              copy,
              ...Object.fromEntries(images),
            },
          },
        });
      }
      return json({
        data: {
          repository: {
            pullRequests: { nodes: openPulls(variables.head).map(status) },
          },
        },
      });
    }
    if (method !== 'GET') {
      github.writes.push({
        method,
        path: pathname,
        body: request.postDataJSON(),
      });
    }
    const asked = `${method} ${pathname.slice(repo.length + 1)}`;
    if (github.slow === asked) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    if (github.fail === asked) return json({ message: 'Server Error' }, 500);

    if (pathname === '/user' || pathname.startsWith('/users/')) {
      return json({ login: 'brgarcias', name: 'Bruno Garcia' });
    }
    if (pathname === repo) {
      return json({
        owner: { login: 'brgarcias' },
        permissions: { push: true },
      });
    }
    if (pathname === `${repo}/pulls`) {
      if (method === 'POST') {
        const asked = request.postDataJSON() as {
          title: string;
          body?: string;
          head: string;
        };
        const name = asked.head.replace(/^brgarcias:/, '');
        const created = github.branches.get(name);
        const pull: Pull = {
          number: 32 + github.pulls.length,
          title: asked.title,
          body: asked.body ?? '',
          branch: name,
          head: created?.head ?? 'main1',
          labels: [],
          files: created?.files ?? [],
          state: 'open',
        };
        github.pulls.push(pull);
        return json(rest(pull), 201);
      }
      const head = url.searchParams.get('head')?.replace(/^brgarcias:/, '');
      return json(openPulls(head).map(rest));
    }
    const pullPath = /\/pulls\/(\d+)(\/merge|\/update-branch)?$/.exec(pathname);
    if (pullPath) {
      const pull = github.pulls.find(
        (created) => created.number === Number(pullPath[1]),
      );
      if (pullPath[2] === '/update-branch') {
        return json({ message: 'Updating pull request branch.' }, 202);
      }
      if (pullPath[2] === '/merge') {
        if (github.refuseMerge) {
          return json(
            { message: 'Required status check "quality" is failing.' },
            405,
          );
        }
        if (pull) pull.state = 'merged';
        else github.merged = true;
        return json({ merged: true });
      }
      if (method === 'PATCH' && pull) {
        pull.state = 'closed';
        return json(rest(pull));
      }
    }
    const labelled = /\/issues\/(\d+)\/labels$/.exec(pathname);
    if (labelled && method === 'PUT') {
      const pull = github.pulls.find(
        (created) => created.number === Number(labelled[1]),
      );
      const { labels } = request.postDataJSON() as { labels: string[] };
      if (pull) pull.labels = labels;
      return json(labels.map((name, id) => ({ id: id + 1, name })));
    }
    if (pathname === `${repo}/git/refs` && method === 'POST') {
      const { ref, sha } = request.postDataJSON() as {
        ref: string;
        sha: string;
      };
      github.branches.set(ref.replace('refs/heads/', ''), {
        head: sha,
        files: [],
      });
      return json({ ref, object: { sha } }, 201);
    }
    const ref = `${repo}/git/refs/heads/`;
    if (pathname.startsWith(ref) && method === 'DELETE') {
      github.branches.delete(pathname.slice(ref.length));
      return route.fulfill({ status: 204 });
    }
    if (pathname === `${repo}/branches/main`) {
      return json({ commit: { sha: 'main1' } });
    }
    const compared = /\/compare\/.+?\.\.\.(.+)$/.exec(pathname);
    if (compared) {
      const pull =
        everyPull().find((each) => each.head === compared[1]) ?? aboutPull();
      return json({
        behind_by: github.behind ? 1 : 0,
        // A file that is not text comes without a patch, as on GitHub.
        files: pull.files.map((file) =>
          file.filename.endsWith('.json')
            ? { ...file, patch: '@@ -1 +1 @@' }
            : file,
        ),
      });
    }
    const folder = /\/git\/trees\/main:content\/(.+)$/.exec(pathname);
    if (folder) {
      const dir = path.join(contentDir, folder[1]);
      return json({
        tree: readdirSync(dir).map((name) => ({
          path: name,
          type: 'blob',
          sha: blob(readFileSync(path.join(dir, name), 'utf8')),
        })),
      });
    }
    // The media folders: the library's, and one per list with images.
    if (pathname === `${repo}/git/trees/main:public/images/uploads`) {
      return json({
        tree: github.media.map((name) => ({
          path: name,
          type: 'blob',
          sha: blob(name),
          size: name.length,
        })),
      });
    }
    // Any other folder: empty, or missing as on GitHub when no branch has
    // it, like the folders the résumé's fields keep what is sent in.
    const listed = /\/git\/trees\/main:(.+)$/.exec(pathname);
    if (listed && !existsSync(path.join(process.cwd(), listed[1]))) {
      return json({ message: 'Not Found' }, 404);
    }
    if (pathname.startsWith(`${repo}/git/trees/`)) return json({ tree: [] });
    const file = /\/git\/blobs\/(.+)$/.exec(pathname);
    if (file && blobs.has(file[1])) {
      const text = blobs.get(file[1]) ?? '';
      return json({
        content: Buffer.from(text).toString('base64'),
        encoding: 'base64',
      });
    }
    if (pathname === `${repo}/commits`) {
      return json([
        { commit: { author: { name: 'Bruno Garcia', date: '2026-10-24' } } },
      ]);
    }
    if (pathname.endsWith('/status')) return json({ statuses: [] });
    if (pathname === `${repo}/issues`) return json([]);
    return json({ message: 'Not Found' }, 404);
  }

  await page.route('https://api.github.com/**', handle);
  return github;
}

const writes = (github: { writes: Write[] }) =>
  github.writes.map(({ method, path }) => `${method} ${path}`);

// The card reads GitHub again when the route changes.
async function refreshCard(page: Page) {
  await page.evaluate(() =>
    window.dispatchEvent(new HashChangeEvent('hashchange')),
  );
}

const statusCard = (page: Page) =>
  page.getByRole('region', { name: 'Status no GitHub' });

// Opens an entry of a list, as published on main.
async function openEntry(page: Page, list: string, slug: string) {
  await page.goto(`/admin#/collections/${list}/entries/${slug}`);
  await expect(page.getByRole('button', { name: 'Publicado' })).toBeVisible();
}

async function chooseUnpublish(page: Page) {
  await page.getByRole('button', { name: 'Publicado' }).click();
  await page.getByRole('menuitem', { name: 'Despublicar' }).click();
}

async function chooseRemoval(page: Page) {
  await page.getByRole('button', { name: 'Excluir entrada publicada' }).click();
}

// Opens the résumé item, as published on main.
async function openResume(page: Page) {
  await page.goto('/admin#/collections/resume/entries/resume');
  await expect(page.getByRole('button', { name: 'Publicado' })).toBeVisible();
}

// A PDF of a few bytes.
const pdf = (text: string) => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);

// Sends a file from the computer in a field of the résumé (0 is English, 1
// Portuguese and 2 Spanish) and chooses it. The picker opens with nothing
// selected, and selects a file once it is sent.
async function sendFile(
  page: Page,
  field: number,
  name: string,
  buffer: Buffer,
) {
  await page
    .getByRole('button', { name: 'Escolha um arquivo diferente' })
    .nth(field)
    .click();
  await page
    .locator('input[type=file]')
    .setInputFiles({ name, mimeType: 'application/pdf', buffer });
  await page.getByRole('button', { name: 'Escolher selecionado' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
}

// The picker of a field of the résumé, open.
async function openPicker(page: Page, field: number) {
  await page
    .getByRole('button', { name: 'Escolha um arquivo diferente' })
    .nth(field)
    .click();
  const picker = page.getByRole('dialog');
  await expect(picker).toBeVisible();
  return picker;
}

const saveFailed = 'Falha ao persistir na entrada: ';

// The commits the panel made, and what each one adds: path and text.
const commits = (github: { writes: Write[] }) =>
  github.writes
    .filter((write) => write.path === 'createCommitOnBranch')
    .map((write) => write.body as CommitInput);
const added = (commit: CommitInput) =>
  commit.fileChanges.additions
    .map((file) => [file.path, Buffer.from(file.contents, 'base64').toString()])
    .sort(([one], [other]) => one.localeCompare(other));

// Where each language's résumé lives, whatever the name of the file sent.
const resumes = {
  english: 'public/documents/cv/EN/Bruno_Garcia_Full_Stack.pdf',
  portuguese: 'public/documents/cv/PT/Bruno_Garcia_Full_Stack_PTBR.pdf',
  spanish: 'public/documents/cv/ES/Bruno_Garcia_Full_Stack_ES.pdf',
};
const resumeTitle = 'chore(conteúdo): atualiza "resume" em Currículo';

// Asks for the removal of the test content's hidden project, which opens
// the pull request #32, and waits for the card to show it.
async function askRemoval(page: Page) {
  const github = await fakeGitHub(page);
  github.copy = false;
  await openEntry(page, 'projects', '99-exemplo-desativado');
  await chooseRemoval(page);
  await expect(statusCard(page).locator('.pr-status__toggle')).toHaveText(
    'Remoção · PR #32 · checks rodando',
  );
  return github;
}

const removalRef = `${repo}/git/refs/heads/cms-remove/projects/99-exemplo-desativado`;
const trocafone = 'content/experiences/2021-03-trocafone.json';
const unpublishQuestion =
  'Despublicar este item? O painel abre um PR que o marca como desativado. Depois de publicado, ele sai do site e continua salvo aqui no painel.';
const unsavedWarning =
  ' As alterações que você não salvou neste formulário serão perdidas.';
const removalQuestion =
  'Remover este item de vez? O painel abre um PR que apaga o arquivo do item e as imagens que só ele usa. Depois de publicado, só o histórico do Git guarda uma cópia.';
const publishRemovalQuestion =
  'Publicar a remoção agora? O item sai do site e do painel.';
const cancelRemovalQuestion =
  'Cancelar a remoção? O PR é fechado e o item fica como está.';
// What opening a pull request for an entry writes: nothing on main.
const opensPullRequest = [
  `POST ${repo}/git/refs`,
  'POST createCommitOnBranch',
  `POST ${repo}/pulls`,
];

// The questions the panel asked, and the answer the next ones get.
let dialogs = { accept: true, seen: [] as string[] };

test.beforeEach(async ({ page }) => {
  // Decap and the panel confirm before publishing, unpublishing and deleting.
  dialogs = { accept: true, seen: [] };
  page.on('dialog', (dialog) => {
    dialogs.seen.push(dialog.message());
    return dialogs.accept ? dialog.accept() : dialog.dismiss();
  });
  await page.addInitScript(() =>
    localStorage.setItem(
      'decap-cms-user',
      JSON.stringify({ backendName: 'github', token: 'token' }),
    ),
  );
});

test('mostra os checks do PR no painel e só publica com tudo verde', async ({
  page,
}) => {
  const github = await fakeGitHub(page);
  await page.goto('/admin#/collections/site/entries/about');
  const card = page.getByRole('region', { name: 'Status no GitHub' });
  const toggle = card.locator('.pr-status__toggle');
  await expect(toggle).toHaveText('PR #31 · checks rodando');
  await expect(card.getByRole('listitem')).toHaveText([
    /Deploy Preview\s*passou/,
    /Pages changed\s*ignorado/,
    /quality\s*rodando/,
  ]);
  await expect(
    card.getByRole('link', { name: 'Ver a prévia' }),
  ).toHaveAttribute('href', preview);

  // "Publicar" looks disabled, and a click on it opens the card instead.
  const publish = page.getByRole('button', { name: 'Publicar', exact: true });
  await expect(publish).toHaveCSS('opacity', '0.45');
  await publish.click();
  await expect(toggle).toBeFocused();
  await expect(page.getByText('Publicar agora')).toBeHidden();

  // The card may be out of date: publishing asks GitHub again.
  github.checks = 'green';
  await refreshCard(page);
  await expect(toggle).toHaveText('PR #31 · tudo verde');
  await expect(publish).toHaveCSS('opacity', '1');
  github.checks = 'pending';
  await publish.click();
  await page.getByText('Publicar agora').click();
  await expect(
    page.getByText(
      'Falha ao publicar: os checks do PR #31 ainda estão rodando. Publique quando tudo ficar verde.',
    ),
  ).toBeVisible();
  await expect(toggle).toHaveText('PR #31 · checks rodando');
  expect(writes(github)).toEqual([]);

  github.checks = 'green';
  await refreshCard(page);
  await expect(toggle).toHaveText('PR #31 · tudo verde');
  await publish.click();
  await page.getByText('Publicar agora').click();
  await expect(page.getByText('Entrada publicada')).toBeVisible();
  // GitHub squash-merges the pull request and signs that commit.
  expect(writes(github)).toEqual([
    `PUT ${repo}/pulls/31/merge`,
    `DELETE ${repo}/git/refs/heads/${branch}`,
  ]);
  expect(github.writes[0].body).toMatchObject({ merge_method: 'squash' });
  await expect(card).toBeHidden();
});

test('mostra o check que falhou', async ({ page }) => {
  const github = await fakeGitHub(page);
  github.checks = 'failure';
  await page.goto('/admin#/collections/site/entries/about');
  const card = page.getByRole('region', { name: 'Status no GitHub' });
  await expect(card.locator('.pr-status__toggle')).toHaveText(
    'PR #31 · check falhou',
  );
  await expect(card.locator('.pr-status__summary')).toHaveText(
    'O check quality falhou. Veja o motivo no GitHub.',
  );
  await expect(card.getByRole('link', { name: 'quality' })).toHaveAttribute(
    'href',
    'https://github.com/brgarcias/new-portfolio/actions/runs/1',
  );
  await expect(
    page.getByRole('button', { name: 'Publicar', exact: true }),
  ).toHaveCSS('opacity', '0.45');
});

test('salva cada alteração num commit assinado pelo GitHub', async ({
  page,
}) => {
  const github = await fakeGitHub(page);
  github.behind = true;
  await page.goto('/admin#/collections/site/entries/about');
  const field = page
    .getByRole('textbox', { name: 'Título de como trabalho' })
    .first();
  await expect(field).toHaveValue('How I work');
  await field.fill('How I build');
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Entrada salva')).toBeVisible();

  // One commit by createCommitOnBranch, which GitHub signs, and then a merge
  // of main, which GitHub also signs, because the branch was behind.
  expect(writes(github)).toEqual([
    'POST createCommitOnBranch',
    `PUT ${repo}/pulls/31/update-branch`,
  ]);
  const commit = github.writes[0].body as CommitInput;
  expect(commit.branch).toEqual({
    repositoryNameWithOwner: 'brgarcias/new-portfolio',
    branchName: branch,
  });
  expect(commit.expectedHeadOid).toBe('head1');
  expect(commit.message).toEqual({ headline: title });
  expect(commit.fileChanges.deletions).toEqual([]);
  const [file] = commit.fileChanges.additions;
  expect(file.path).toBe('content/site/about.json');
  const saved = JSON.parse(Buffer.from(file.contents, 'base64').toString());
  expect(saved.en.principlesTitle).toBe('How I build');
  expect(saved.pt.principlesTitle).toBe('Como trabalho');
  expect(github.writes[1].body).toEqual({ expected_head_sha: 'head2' });
});

test('mostra os PRs abertos no fluxo de trabalho e atualiza o que está atrás da main', async ({
  page,
}) => {
  const github = await fakeGitHub(page);
  github.behind = true;
  await page.goto('/admin#/workflow');
  const card = page.getByRole('region', { name: 'Status no GitHub' });
  await expect(card.locator('.pr-status__toggle')).toHaveText(
    'PRs abertos · 1',
  );
  await expect(
    card.getByRole('link', { name: '#31 Atualiza "about" em Textos do site' }),
  ).toHaveAttribute(
    'href',
    'https://github.com/brgarcias/new-portfolio/pull/31',
  );
  await expect(card.locator('.pr-status__summary')).toHaveText(
    'A main mudou depois deste PR. Atualize para os checks rodarem de novo.',
  );
  await expect(
    page.getByRole('button', { name: 'Publicar alterações' }),
  ).toHaveCSS('opacity', '0.45');

  await card.getByRole('button', { name: 'Atualizar com a main' }).click();
  await expect(
    card.getByRole('button', { name: 'Atualizando…' }),
  ).toBeDisabled();
  expect(writes(github)).toEqual([`PUT ${repo}/pulls/31/update-branch`]);
  expect(github.writes[0].body).toEqual({ expected_head_sha: 'head1' });

  // The card can be closed, and it stays closed.
  await card.locator('.pr-status__toggle').click();
  await expect(card.locator('.pr-status__body')).toBeHidden();
  await page.reload();
  await expect(card.locator('.pr-status__toggle')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
});

test('não grava direto na main', async ({ page }) => {
  const github = await fakeGitHub(page);
  github.checks = 'green';
  github.refuseMerge = true;
  await page.goto('/admin#/collections/site/entries/about');
  await expect(page.locator('.pr-status__toggle')).toHaveText(
    'PR #31 · tudo verde',
  );
  // When GitHub refuses the merge, Decap would commit to main instead.
  await page.getByRole('button', { name: 'Publicar', exact: true }).click();
  await page.getByText('Publicar agora').click();
  await expect(
    page.getByText(
      'Falha ao publicar: o GitHub não aceitou o merge do PR #31. Confira os checks e tente de novo.',
    ),
  ).toBeVisible();
  expect(writes(github)).toEqual([`PUT ${repo}/pulls/31/merge`]);
});

test('não apaga mídia direto na main', async ({ page }) => {
  const github = await fakeGitHub(page);
  github.media = ['solta.webp'];
  await page.goto('/admin#/collections/experiences');
  await page.getByRole('button', { name: 'Mídia' }).click();
  await page.getByText('solta.webp').click();
  // Decap deletes a file of the library with a commit to main.
  await page.getByRole('button', { name: 'Excluir selecionado' }).click();
  await expect(
    page.getByText(
      'a main só aceita mudanças por PR, e o painel não grava nela direto. Envie imagens pelo campo do próprio item. Para apagar uma imagem solta, use o GitHub.',
    ),
  ).toBeVisible();
  expect(writes(github)).toEqual([]);
});

test('marca os itens desativados na lista e filtra por eles', async ({
  page,
}) => {
  await fakeGitHub(page);
  await page.goto('/admin#/collections/experiences');
  const titles = page.locator('a[href*="/entries/"] h2');
  const hidden = '(desativado) Exemplo desativado — Item de teste (2016-01)';
  await expect(titles.filter({ hasText: 'Exemplo desativado' })).toHaveText(
    hidden,
  );
  await expect(titles.filter({ hasText: 'Trocafone' })).toHaveText(
    'Trocafone — Tech Lead (2021-03)',
  );
  await expect(titles).toHaveCount(9);

  await page.getByRole('button', { name: 'Filtrar por' }).click();
  await page.getByRole('menuitem', { name: 'Desativados' }).click();
  await expect(titles).toHaveText([hidden]);

  // The entry's own switch is what turns it back on.
  await titles.first().click();
  await expect(
    page.getByRole('switch', { name: 'Desativado' }).first(),
  ).toHaveAttribute('aria-checked', 'true');

  // Every list has the mark and the filter.
  await page.goto('/admin#/collections/projects');
  await expect(titles.filter({ hasText: 'Exemplo desativado' })).toHaveText(
    '(desativado) 99. Exemplo desativado',
  );
  for (const list of ['education', 'courses', 'cases', 'initiatives']) {
    await page.goto(`/admin#/collections/${list}`);
    await expect(
      page.getByRole('button', { name: 'Filtrar por' }),
    ).toBeVisible();
  }
});

test('despublica um item num PR que o marca como desativado', async ({
  page,
}) => {
  const github = await fakeGitHub(page);
  await openEntry(page, 'experiences', '2021-03-trocafone');
  await chooseUnpublish(page);

  // The page loads again, with the pull request the panel opened.
  await expect(statusCard(page).locator('.pr-status__toggle')).toHaveText(
    'PR #32 · checks rodando',
  );
  await expect(
    page.getByRole('switch', { name: 'Desativado' }).first(),
  ).toHaveAttribute('aria-checked', 'true');
  expect(dialogs.seen).toEqual([unpublishQuestion]);

  // A branch, one commit that GitHub signs, the pull request and Decap's
  // label, ready to publish.
  expect(writes(github)).toEqual([
    ...opensPullRequest,
    `PUT ${repo}/issues/32/labels`,
  ]);
  const [ref, commit, pull, labels] = github.writes.map((write) => write.body);
  const headline =
    'chore(conteúdo): desativa "2021-03-trocafone" em Experiência';
  expect(ref).toEqual({
    ref: 'refs/heads/cms/experiences/2021-03-trocafone',
    sha: 'main1',
  });
  expect(commit).toMatchObject({
    branch: { branchName: 'cms/experiences/2021-03-trocafone' },
    expectedHeadOid: 'main1',
    message: { headline },
  });
  expect(pull).toMatchObject({ title: headline, base: 'main' });
  expect(labels).toEqual({ labels: ['decap-cms/pending_publish'] });

  // The file is the one on main, in Decap's format, hidden in every language.
  const { additions, deletions } = (commit as CommitInput).fileChanges;
  expect(deletions).toEqual([]);
  expect(additions.map((file) => file.path)).toEqual([trocafone]);
  const published = JSON.parse(
    readFileSync(path.join(process.cwd(), 'tests/fixtures', trocafone), 'utf8'),
  ) as Record<string, object>;
  const hidden = Object.fromEntries(
    Object.entries(published).map(([language, fields]) => [
      language,
      { ...fields, hidden: true },
    ]),
  );
  expect(Buffer.from(additions[0].contents, 'base64').toString()).toBe(
    `${JSON.stringify(hidden, null, 2)}\n`,
  );
});

test('despublica pelo teclado', async ({ page }) => {
  const github = await fakeGitHub(page);
  const entries = ['2021-03-trocafone', '2024-09-serasa'];
  for (const [index, key] of ['Enter', 'Space'].entries()) {
    await openEntry(page, 'experiences', entries[index]);
    await page.getByRole('button', { name: 'Publicado' }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(
      page.getByRole('menuitem', { name: 'Despublicar' }),
    ).toBeFocused();
    await page.keyboard.press(key);
    await expect(statusCard(page).locator('.pr-status__toggle')).toHaveText(
      `PR #${32 + index} · checks rodando`,
    );
  }
  expect(github.pulls.map((pull) => pull.branch)).toEqual(
    entries.map((slug) => `cms/experiences/${slug}`),
  );
});

test('avisa quando o item já está desativado', async ({ page }) => {
  const github = await fakeGitHub(page);
  await openEntry(page, 'experiences', '2016-01-exemplo-desativado');
  await chooseUnpublish(page);
  await expect(statusCard(page)).toContainText(
    'Este item já está desativado. Para voltar ao site, desligue “Desativado”, salve e publique.',
  );
  expect(dialogs.seen).toEqual([]);
  expect(writes(github)).toEqual([]);
});

test('avisa que as alterações não salvas se perdem', async ({ page }) => {
  const github = await fakeGitHub(page);
  await openEntry(page, 'experiences', '2021-03-trocafone');
  const role = page.getByRole('textbox', { name: 'Cargo' }).first();
  await role.fill('Tech Lead II');
  dialogs.accept = false;
  await chooseUnpublish(page);
  await expect
    .poll(() => dialogs.seen)
    .toEqual([unpublishQuestion + unsavedWarning]);
  // Answering no leaves everything as it was, with the menu closed.
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  await expect(role).toHaveValue('Tech Lead II');
  expect(writes(github)).toEqual([]);
});

test('abre um só PR com dois pedidos seguidos', async ({ page }) => {
  const github = await fakeGitHub(page);
  github.slow = 'POST pulls';
  await openEntry(page, 'experiences', '2021-03-trocafone');
  await chooseUnpublish(page);
  await expect(statusCard(page)).toContainText(
    'Abrindo o PR que desativa o item…',
  );
  // Asked again while GitHub still answers the first: nothing happens.
  await chooseUnpublish(page);
  await expect(statusCard(page).locator('.pr-status__toggle')).toHaveText(
    'PR #32 · checks rodando',
  );
  expect(dialogs.seen).toEqual([unpublishQuestion]);
  expect(writes(github)).toEqual([
    ...opensPullRequest,
    `PUT ${repo}/issues/32/labels`,
  ]);
});

test('desfaz a branch quando o GitHub falha ao abrir o PR', async ({
  page,
}) => {
  const github = await fakeGitHub(page);
  github.fail = 'POST pulls';
  await openEntry(page, 'experiences', '2021-03-trocafone');
  await chooseUnpublish(page);
  await expect(statusCard(page)).toContainText('Não consegui despublicar:');
  expect(writes(github)).toEqual([
    ...opensPullRequest,
    `DELETE ${repo}/git/refs/heads/cms/experiences/2021-03-trocafone`,
  ]);

  // Nothing was left behind, so asking again works.
  github.fail = '';
  await chooseUnpublish(page);
  await expect(statusCard(page).locator('.pr-status__toggle')).toHaveText(
    'PR #32 · checks rodando',
  );
});

test('abre um PR de remoção com o item e as imagens que só ele usa', async ({
  page,
}) => {
  const github = await fakeGitHub(page);
  github.copy = false;
  await openEntry(page, 'projects', '04-saldofone');
  await chooseRemoval(page);
  await expect.poll(() => writes(github)).toEqual(opensPullRequest);
  expect(dialogs.seen).toEqual([removalQuestion]);

  const [ref, commit, pull] = github.writes.map((write) => write.body);
  const headline = 'chore(conteúdo): remove "04-saldofone" de Projeto';
  expect(ref).toEqual({
    ref: 'refs/heads/cms-remove/projects/04-saldofone',
    sha: 'main1',
  });
  expect(commit).toMatchObject({
    branch: { branchName: 'cms-remove/projects/04-saldofone' },
    expectedHeadOid: 'main1',
    message: { headline },
  });
  // The file and the preview, which only this project uses. The other image
  // is also the one of the case study about the same system, and stays.
  const removed = [
    'content/projects/04-saldofone.json',
    'public/images/projects/saldofone-dashboard-preview-card.webp',
  ];
  expect((commit as CommitInput).fileChanges).toEqual({
    additions: [],
    deletions: removed.map((file) => ({ path: file })),
  });
  expect(pull).toMatchObject({
    title: headline,
    base: 'main',
    body: `Remoção pedida no painel de conteúdo.\n\nApaga:\n${removed.map((file) => `- \`${file}\``).join('\n')}`,
  });
  // Without Decap's label, and off its cms/ branches, which it takes for
  // entries of the workflow.
  expect(github.pulls).toMatchObject([
    { branch: 'cms-remove/projects/04-saldofone', labels: [] },
  ]);
});

test('mantém as imagens que a cópia dos testes usa', async ({ page }) => {
  const github = await fakeGitHub(page);
  await openEntry(page, 'projects', '04-saldofone');
  await chooseRemoval(page);
  await expect.poll(() => writes(github)).toEqual(opensPullRequest);
  // tests/fixtures/content names both images: without them, the build of
  // the tests would break.
  expect((github.writes[1].body as CommitInput).fileChanges.deletions).toEqual([
    { path: 'content/projects/04-saldofone.json' },
  ]);

  // A folder the panel cannot read may name them too: no image leaves.
  github.copy = null;
  await openEntry(page, 'projects', '05-malka-rh');
  await chooseRemoval(page);
  await expect
    .poll(() => writes(github))
    .toEqual([...opensPullRequest, ...opensPullRequest]);
  expect((github.writes[4].body as CommitInput).fileChanges.deletions).toEqual([
    { path: 'content/projects/05-malka-rh.json' },
  ]);
});

test('não abre duas remoções do mesmo item', async ({ page }) => {
  const github = await fakeGitHub(page);
  github.copy = false;
  await openEntry(page, 'projects', '99-exemplo-desativado');
  await chooseRemoval(page);
  await expect.poll(() => writes(github)).toEqual(opensPullRequest);
  // Its images are not on main, so only the file goes.
  expect((github.writes[1].body as CommitInput).fileChanges.deletions).toEqual([
    { path: 'content/projects/99-exemplo-desativado.json' },
  ]);

  await chooseRemoval(page);
  await expect(statusCard(page)).toContainText(
    'Já existe uma remoção aberta para este item: PR #32.',
  );
  expect(dialogs.seen).toEqual([removalQuestion]);
  expect(writes(github)).toEqual(opensPullRequest);
});

test('desfaz a branch quando o GitHub falha ao abrir a remoção', async ({
  page,
}) => {
  const github = await fakeGitHub(page);
  github.fail = 'POST pulls';
  await openEntry(page, 'projects', '04-saldofone');
  await chooseRemoval(page);
  await expect(statusCard(page)).toContainText('Não consegui abrir a remoção:');
  expect(writes(github)).toEqual([
    ...opensPullRequest,
    `DELETE ${repo}/git/refs/heads/cms-remove/projects/04-saldofone`,
  ]);
});

test('só publica a remoção com tudo verde', async ({ page }) => {
  const github = await askRemoval(page);
  const card = statusCard(page);
  const toggle = card.locator('.pr-status__toggle');
  const publish = card.getByRole('button', { name: 'Publicar remoção' });
  await expect(card.locator('.pr-status__summary')).toHaveText(
    '2 de 3 checks prontos. “Publicar remoção” libera quando tudo ficar verde.',
  );
  await expect(card.getByRole('listitem')).toHaveText([
    /Deploy Preview\s*passou/,
    /Pages changed\s*ignorado/,
    /quality\s*rodando/,
  ]);

  // The button looks blocked, and a click on it only says why. Playwright
  // takes aria-disabled for a button that cannot be clicked, so it is forced.
  await expect(publish).toHaveAttribute('aria-disabled', 'true');
  await publish.click({ force: true });
  await expect(card).toContainText(
    'os checks do PR #32 ainda estão rodando. Publique quando tudo ficar verde.',
  );
  expect(writes(github)).toEqual(opensPullRequest);

  // The card may be out of date: publishing asks GitHub again.
  github.checks = 'green';
  await refreshCard(page);
  await expect(toggle).toHaveText('Remoção · PR #32 · tudo verde');
  await expect(card.locator('.pr-status__summary')).toHaveText(
    'Tudo verde: pode publicar a remoção.',
  );
  await expect(publish).toHaveAttribute('aria-disabled', 'false');
  github.checks = 'pending';
  await publish.click();
  await expect(toggle).toHaveText('Remoção · PR #32 · checks rodando');
  await expect(card).toContainText('os checks do PR #32 ainda estão rodando');
  expect(writes(github)).toEqual(opensPullRequest);
  expect(dialogs.seen).toEqual([removalQuestion]);

  github.checks = 'green';
  await refreshCard(page);
  await expect(toggle).toHaveText('Remoção · PR #32 · tudo verde');
  await publish.click();
  // The panel goes back to the list and reads GitHub again.
  await expect(page).toHaveURL(/#\/collections\/projects$/);
  await expect(page.getByText('Malka RH').first()).toBeVisible();
  await expect(card).toBeHidden();
  expect(dialogs.seen).toEqual([removalQuestion, publishRemovalQuestion]);
  // GitHub squash-merges the pull request and signs that commit.
  expect(writes(github)).toEqual([
    ...opensPullRequest,
    `PUT ${repo}/pulls/32/merge`,
    `DELETE ${removalRef}`,
  ]);
  expect(github.writes[3].body).toMatchObject({
    merge_method: 'squash',
    sha: 'head2',
  });
});

test('não publica a remoção quando o GitHub recusa o merge', async ({
  page,
}) => {
  const github = await askRemoval(page);
  github.checks = 'green';
  github.refuseMerge = true;
  await refreshCard(page);
  const card = statusCard(page);
  await expect(card.locator('.pr-status__toggle')).toHaveText(
    'Remoção · PR #32 · tudo verde',
  );
  await card.getByRole('button', { name: 'Publicar remoção' }).click();
  // Decap would commit the removal to main instead.
  await expect(card).toContainText(
    'Não consegui publicar a remoção: o GitHub não aceitou o merge do PR #32. Confira os checks e tente de novo.',
  );
  expect(writes(github)).toEqual([
    ...opensPullRequest,
    `PUT ${repo}/pulls/32/merge`,
  ]);
});

test('cancela a remoção', async ({ page }) => {
  const github = await askRemoval(page);
  const card = statusCard(page);
  await card.getByRole('button', { name: 'Cancelar remoção' }).click();
  await expect(card).toBeHidden();
  expect(dialogs.seen).toEqual([removalQuestion, cancelRemovalQuestion]);
  expect(writes(github)).toEqual([
    ...opensPullRequest,
    `PATCH ${repo}/pulls/32`,
    `DELETE ${removalRef}`,
  ]);
  expect(github.writes[3].body).toEqual({ state: 'closed' });
  // The entry is as it was, and its removal can be asked again.
  await chooseRemoval(page);
  await expect(card.locator('.pr-status__toggle')).toHaveText(
    'Remoção · PR #33 · checks rodando',
  );
});

test('diz o que fazer quando a remoção entra em conflito', async ({ page }) => {
  const github = await askRemoval(page);
  github.conflict = true;
  await refreshCard(page);
  const card = statusCard(page);
  await expect(card.locator('.pr-status__toggle')).toHaveText(
    'Remoção · PR #32 · com conflito',
  );
  await expect(card.locator('.pr-status__summary')).toHaveText(
    'Este PR tem conflitos com a main: o item mudou depois do pedido. Cancele a remoção e peça de novo.',
  );
  const publish = card.getByRole('button', { name: 'Publicar remoção' });
  await expect(publish).toHaveAttribute('aria-disabled', 'true');
  await publish.click({ force: true });
  await expect(card).toContainText(
    'o PR #32 tem conflitos com a main. Cancele a remoção e peça de novo.',
  );
  expect(writes(github)).toEqual(opensPullRequest);
});

test('mostra as remoções no fluxo de trabalho, sem travar o Publicar dos outros itens', async ({
  page,
}) => {
  const github = await askRemoval(page);
  // The About text is ready, and the removal still waits for its checks.
  github.checks = 'green';
  github.pulls[0].checks = 'pending';
  await page.goto('/admin#/workflow');
  const card = statusCard(page);
  await expect(card.locator('.pr-status__toggle')).toHaveText(
    'PRs abertos · 2',
  );
  const removal = card.locator('.pr-status__pr', { hasText: 'Remoção' });
  await expect(
    removal.getByRole('link', {
      name: '#32 Remove "99-exemplo-desativado" de Projeto',
    }),
  ).toHaveAttribute(
    'href',
    'https://github.com/brgarcias/new-portfolio/pull/32',
  );
  await expect(
    removal.getByRole('button', { name: 'Publicar remoção' }),
  ).toHaveAttribute('aria-disabled', 'true');
  await expect(
    removal.getByRole('button', { name: 'Cancelar remoção' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Publicar alterações' }),
  ).toHaveCSS('opacity', '1');
});

test('mantém a imagem que outro texto cita num link', async ({ page }) => {
  const github = await fakeGitHub(page);
  github.copy = false;
  // Not the value of a field, as in the case study: a link inside a text.
  github.extra = {
    'site/nota.json': JSON.stringify({
      en: {
        text: 'See [the card](/images/projects/saldofone-dashboard-preview-card.webp).',
      },
    }),
  };
  await openEntry(page, 'projects', '04-saldofone');
  await chooseRemoval(page);
  await expect.poll(() => writes(github)).toEqual(opensPullRequest);
  expect((github.writes[1].body as CommitInput).fileChanges.deletions).toEqual([
    { path: 'content/projects/04-saldofone.json' },
  ]);
});

test('ignora um PR de fork com nome de remoção', async ({ page }) => {
  const github = await fakeGitHub(page);
  github.checks = 'green';
  github.copy = false;
  // Anyone can open a pull request from a fork, with any branch name and any
  // change in it. The card must not offer to publish it.
  github.pulls.push({
    number: 32,
    title: 'chore(conteúdo): remove "99-exemplo-desativado" de Projeto',
    body: '',
    branch: 'cms-remove/projects/99-exemplo-desativado',
    head: 'fork1',
    labels: [],
    files: [],
    state: 'open',
    fork: true,
  });
  await page.goto('/admin#/workflow');
  const card = statusCard(page);
  await expect(card.locator('.pr-status__toggle')).toHaveText(
    'PRs abertos · 1',
  );
  await expect(card.locator('.pr-status__pr')).toHaveCount(1);
  await expect(
    card.getByRole('button', { name: 'Publicar remoção' }),
  ).toHaveCount(0);

  // Nor does it count as the entry's removal: asking for one opens the
  // panel's own pull request.
  await openEntry(page, 'projects', '99-exemplo-desativado');
  await chooseRemoval(page);
  await expect(card.locator('.pr-status__toggle')).toHaveText(
    'Remoção · PR #33 · tudo verde',
  );
  expect(writes(github)).toEqual(opensPullRequest);
});

test('mostra o currículo com um PDF por idioma', async ({ page }) => {
  await fakeGitHub(page);
  await page.goto('/admin#/collections/resume');
  await expect(
    page.getByRole('complementary').getByRole('link', { name: 'Currículo' }),
  ).toBeVisible();
  await openResume(page);
  for (const [label, address] of [
    ['Currículo em inglês', '/documents/cv/EN/Bruno_Garcia_Full_Stack.pdf'],
    [
      'Currículo em português',
      '/documents/cv/PT/Bruno_Garcia_Full_Stack_PTBR.pdf',
    ],
    [
      'Currículo em espanhol',
      '/documents/cv/ES/Bruno_Garcia_Full_Stack_ES.pdf',
    ],
  ]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
    await expect(page.getByText(address, { exact: true })).toBeVisible();
  }
  await expect(
    page.getByRole('button', { name: 'Escolha um arquivo diferente' }),
  ).toHaveCount(3);
  // Only a file from the computer: no address typed by hand.
  await expect(page.getByRole('button', { name: /URL/ })).toHaveCount(0);
});

test('troca o currículo de um idioma num PR, no endereço de sempre', async ({
  page,
}) => {
  const github = await fakeGitHub(page);
  await openResume(page);
  // A file that is not text, under a name Decap rewrites.
  const sent = Buffer.concat([
    pdf('EN novo'),
    Buffer.from([0, 255, 128, 37, 200]),
  ]);
  await sendFile(page, 0, 'Meu CV (Final) Ação.PDF', sent);
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Entrada salva')).toBeVisible();

  // A branch, one signed commit, the pull request and Decap's label.
  expect(writes(github)).toEqual([
    ...opensPullRequest,
    `PUT ${repo}/issues/32/labels`,
  ]);
  const [ref, commit, pull] = github.writes.map((write) => write.body);
  expect(ref).toEqual({ ref: 'refs/heads/cms/resume/resume', sha: 'main1' });
  expect(commit).toMatchObject({
    branch: { branchName: 'cms/resume/resume' },
    expectedHeadOid: 'main1',
    message: { headline: resumeTitle },
  });
  expect(pull).toMatchObject({ title: resumeTitle, base: 'main' });

  // The commit has the PDF alone, byte for byte, where the English résumé
  // has always been: not the name it came with, nor the item's file.
  const { additions, deletions } = (commit as CommitInput).fileChanges;
  expect(deletions).toEqual([]);
  expect(additions.map((file) => file.path)).toEqual([resumes.english]);
  expect(Buffer.from(additions[0].contents, 'base64').equals(sent)).toBe(true);

  // The item is in the workflow now, with the address it always had.
  await expect(
    page.getByRole('button', { name: 'Status: Rascunho' }),
  ).toBeVisible();
  await expect(
    page.getByText('/documents/cv/EN/Bruno_Garcia_Full_Stack.pdf', {
      exact: true,
    }),
  ).toBeVisible();
});

test('fica com o PDF escolhido quando o campo recebeu mais de um', async ({
  page,
}) => {
  const github = await fakeGitHub(page);
  await openResume(page);
  await sendFile(page, 0, 'primeiro.pdf', pdf('o escolhido'));
  // A second file goes up, which the picker selects, and the first is chosen
  // again.
  const picker = await openPicker(page, 0);
  await page.locator('input[type=file]').setInputFiles({
    name: 'segundo.pdf',
    mimeType: 'application/pdf',
    buffer: pdf('o enviado por último'),
  });
  await expect(picker.getByText('segundo.pdf')).toBeVisible();
  await expect(
    picker.getByRole('button', { name: 'Escolher selecionado' }),
  ).toBeEnabled();
  await picker.getByText('primeiro.pdf').click();
  await picker.getByRole('button', { name: 'Escolher selecionado' }).click();
  await expect(picker).toBeHidden();
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Entrada salva')).toBeVisible();

  const [commit] = commits(github);
  expect(added(commit)).toEqual([
    [resumes.english, pdf('o escolhido').toString()],
  ]);
});

test('mantém cada idioma no seu endereço quando os arquivos têm o mesmo nome', async ({
  page,
}) => {
  const github = await fakeGitHub(page);
  await openResume(page);
  await sendFile(page, 0, 'cv.pdf', pdf('em inglês'));
  await sendFile(page, 1, 'cv.pdf', pdf('em português'));
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Entrada salva')).toBeVisible();

  // Each field keeps what it receives apart: no file took the other's place.
  expect(dialogs.seen).toEqual([]);
  const [commit] = commits(github);
  expect(commit.fileChanges.deletions).toEqual([]);
  expect(added(commit)).toEqual([
    [resumes.english, pdf('em inglês').toString()],
    [resumes.portuguese, pdf('em português').toString()],
  ]);
});

test('troca de novo no mesmo PR, sem perder o que ele já tem', async ({
  page,
}) => {
  const github = await fakeGitHub(page);
  await openResume(page);
  await sendFile(page, 0, 'cv.pdf', pdf('inglês, primeira versão'));
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Entrada salva')).toBeVisible();
  const opened = writes(github).length;

  // Another day: the item comes from its pull request. Portuguese goes in,
  // and English again.
  const inWorkflow = page.getByRole('button', { name: 'Status: Rascunho' });
  await page.reload();
  await expect(inWorkflow).toBeVisible();
  await sendFile(page, 1, 'cv.pdf', pdf('português'));
  await sendFile(page, 0, 'cv.pdf', pdf('inglês, segunda versão'));
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Entrada salva')).toBeVisible();

  // One more commit on the same branch, and nothing else.
  expect(writes(github).slice(opened)).toEqual(['POST createCommitOnBranch']);
  const second = commits(github)[1];
  expect(second).toMatchObject({
    branch: { branchName: 'cms/resume/resume' },
    expectedHeadOid: 'head2',
  });
  expect(second.fileChanges.deletions).toEqual([]);
  expect(added(second)).toEqual([
    [resumes.english, pdf('inglês, segunda versão').toString()],
    [resumes.portuguese, pdf('português').toString()],
  ]);

  // And Spanish alone, later: the other two stay in the pull request.
  await page.reload();
  await expect(inWorkflow).toBeVisible();
  await sendFile(page, 2, 'cv.pdf', pdf('espanhol'));
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Entrada salva')).toBeVisible();
  const third = commits(github)[2];
  expect(third.expectedHeadOid).toBe('head3');
  expect(third.fileChanges.deletions).toEqual([]);
  expect(added(third)).toEqual([
    [resumes.english, pdf('inglês, segunda versão').toString()],
    [resumes.spanish, pdf('espanhol').toString()],
    [resumes.portuguese, pdf('português').toString()],
  ]);
});

test('recusa um arquivo que não é PDF', async ({ page }) => {
  const github = await fakeGitHub(page);
  await openResume(page);
  await sendFile(page, 2, 'cv.pdf', Buffer.from('uma planilha, não um PDF'));
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(
    page.getByText(`${saveFailed}o currículo em espanhol precisa ser um PDF.`),
  ).toBeVisible();
  expect(writes(github)).toEqual([]);
});

test('não abre um PR sem um PDF novo', async ({ page }) => {
  const github = await fakeGitHub(page);
  await openResume(page);
  // A file goes up and the picker closes without choosing it.
  const picker = await openPicker(page, 0);
  await page.locator('input[type=file]').setInputFiles({
    name: 'cv.pdf',
    mimeType: 'application/pdf',
    buffer: pdf('não escolhido'),
  });
  await expect(picker.getByText('cv.pdf')).toBeVisible();
  await picker.getByRole('button', { name: 'Close' }).click();
  await expect(picker).toBeHidden();
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(
    page.getByText(
      `${saveFailed}não há um PDF novo para salvar. Escolha o arquivo em um dos campos.`,
    ),
  ).toBeVisible();
  expect(writes(github)).toEqual([]);
});

test('avisa quando o arquivo escolhido saiu do formulário', async ({
  page,
}) => {
  const github = await fakeGitHub(page);
  await openResume(page);
  await sendFile(page, 0, 'cv.pdf', pdf('escolhido e apagado'));
  // The file is deleted in the picker, and the field still names it.
  const picker = await openPicker(page, 0);
  await picker.getByText('cv.pdf').click();
  await picker.getByRole('button', { name: 'Excluir selecionado' }).click();
  await expect(picker.getByText('cv.pdf')).toBeHidden();
  await picker.getByRole('button', { name: 'Close' }).click();
  await expect(picker).toBeHidden();
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(
    page.getByText(
      `${saveFailed}o arquivo do currículo em inglês não está mais no formulário. Escolha o PDF de novo.`,
    ),
  ).toBeVisible();
  expect(writes(github)).toEqual([]);
});

test('publica o currículo pelo fluxo de sempre', async ({ page }) => {
  const github = await fakeGitHub(page);
  await openResume(page);
  await sendFile(page, 1, 'cv.pdf', pdf('português'));
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Entrada salva')).toBeVisible();
  const toggle = statusCard(page).locator('.pr-status__toggle');
  await expect(toggle).toHaveText('PR #32 · checks rodando');

  // Ready to publish, and locked until the checks pass.
  await page.getByRole('button', { name: 'Status: Rascunho' }).click();
  await page.getByRole('menuitem', { name: 'Pronto' }).click();
  await expect(
    page.getByRole('button', { name: 'Status: Pronto' }),
  ).toBeVisible();
  const publish = page.getByRole('button', { name: 'Publicar', exact: true });
  await expect(publish).toHaveCSS('opacity', '0.45');
  github.checks = 'green';
  await refreshCard(page);
  await expect(toggle).toHaveText('PR #32 · tudo verde');
  await expect(publish).toHaveCSS('opacity', '1');

  const saved = writes(github).length;
  await publish.click();
  await page.getByText('Publicar agora').click();
  await expect(page.getByText('Entrada publicada')).toBeVisible();
  // The pull request, which has the PDF alone, is squash-merged.
  expect(writes(github).slice(saved)).toEqual([
    `PUT ${repo}/pulls/32/merge`,
    `DELETE ${repo}/git/refs/heads/cms/resume/resume`,
  ]);
  expect(github.writes[saved].body).toMatchObject({ merge_method: 'squash' });
  await expect(page.getByRole('button', { name: 'Publicado' })).toBeVisible();
  await expect(statusCard(page)).toBeHidden();
});

test('leva ao gerador de invoice pelo menu', async ({ page }) => {
  await fakeGitHub(page);
  await page.goto('/admin#/collections/site');
  const link = page.getByRole('link', { name: 'Invoices' });
  await expect(link).toHaveCount(1);
  // The menu keeps a single link when Decap draws the page again.
  await page.getByRole('link', { name: 'Fluxo de Trabalho' }).click();
  await expect(link).toHaveCount(1);
  await link.click();
  await expect(page).toHaveURL(/\/admin\/invoice$/);
});
