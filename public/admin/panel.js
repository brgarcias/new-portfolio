// Changes to the content panel (Decap CMS, in public/admin/cms). This script
// loads before Decap, adapts it and only then starts it.
//
// Commits: Decap writes commits with GitHub's Git Data API, which leaves them
// unsigned, and main only takes verified commits, through pull requests. Here
// each save becomes one commit made by createCommitOnBranch, which GitHub
// signs, and the panel never writes to main: "Publicar" squash-merges the pull
// request, and GitHub signs that commit too.
//
// Status: a card in the corner shows the checks of the entry's pull request,
// or of every open one on the workflow page. "Publicar" only merges a pull
// request whose checks all passed, and its buttons look disabled until then.
//
// Entries: Decap's "Despublicar" and "Excluir entrada publicada" would each
// delete the entry from main with a commit of their own. The panel takes both
// over before Decap sees them. The first opens the entry's pull request with
// the entry marked as hidden: it stays in content/ and in the panel, and the
// site leaves it out. The second opens a pull request that deletes the
// entry's file and the images only it uses, on a branch of its own
// (cms-remove/...) and without Decap's label: Decap takes every open cms/
// pull request for an entry of the workflow. The card shows that pull request
// too, and publishes or cancels it, as Decap has no place for it.
//
// Résumé: the "Currículo" item has a PDF per language, each at an address
// that never changes. Decap would keep an upload under the name of the file
// sent, so a save puts each PDF at the address of its language instead, and
// the pull request has PDFs alone.
//
// Invoices: the menu has a link to the invoice generator, /admin/invoice.
(() => {
  // Decap starts by itself as soon as it loads, unless this flag is set.
  window.CMS_MANUAL_INIT = true;

  // Decap's class names (emotion targets) for the "Publicar" button of the
  // editor, the workflow card and its "Publicar" button. They come from Decap
  // 3.17.1; check them when updating it.
  const editorPublishButton = '.e1d2l9mo5';
  const workflowCard = '.ewffzyy0';
  const workflowPublishButton = '.ewffzyy1';

  const pendingRefresh = 15_000;
  const settledRefresh = 60_000;

  // The GitHub API of the logged-in session.
  let github = null;
  // config.yml, as Decap read it.
  let config = null;

  async function graphql(api, query, variables) {
    const { data, errors } = await api.request('/graphql', {
      method: 'POST',
      body: JSON.stringify({ query, variables }),
    });
    if (errors?.length) {
      throw new Error(errors.map((error) => error.message).join(' '));
    }
    return data;
  }

  // Decap shows these messages after "Falha ao publicar:" and the like. An
  // error without a name prints only its message.
  function notice(message) {
    const error = new Error(message);
    error.name = '';
    return error;
  }

  // Commits

  const commitMutation = `mutation ($input: CreateCommitOnBranchInput!) {
    createCommitOnBranch(input: $input) { commit { oid } }
  }`;

  const directWrite =
    'a main só aceita mudanças por PR, e o painel não grava nela direto. ' +
    'Envie imagens pelo campo do próprio item. Para apagar uma imagem ' +
    'solta, use o GitHub.';

  const trimSlashes = (path) => path.replace(/^\/+/, '');

  async function commit(api, branch, expectedHeadOid, message, fileChanges) {
    const [headline, ...lines] = message.split('\n');
    const body = lines.join('\n').trim();
    const data = await graphql(api, commitMutation, {
      input: {
        branch: { repositoryNameWithOwner: api.repo, branchName: branch },
        expectedHeadOid,
        message: body ? { headline, body } : { headline },
        fileChanges,
      },
    });
    return data.createCommitOnBranch.commit.oid;
  }

  function updateBranch(api, number, headSha) {
    return api.request(`${api.originRepoURL}/pulls/${number}/update-branch`, {
      method: 'PUT',
      body: JSON.stringify({ expected_head_sha: headSha }),
    });
  }

  // The résumé
  //
  // The "Currículo" item holds no text. Each of its fields is the PDF of a
  // language, and the value the field has on main is the address the site
  // offers that PDF at, which never changes. A PDF sent from the form waits
  // in the field's own folder, which no branch has, under the name it came
  // with. A save puts it at the language's address instead and leaves the
  // item's file out of the commit, so its pull request has PDFs alone.

  // The collection and its only item, in config.yml.
  const resumeName = 'resume';
  // "%PDF-", how a PDF starts, in base64.
  const pdfStart = 'JVBERi0';

  const nothingChosen =
    'não há um PDF novo para salvar. Escolha o arquivo em um dos campos.';

  // The item's configuration, when the save is its own.
  function resumeItem(options, dataFiles) {
    if (options.collectionName !== resumeName) return undefined;
    return config.collections
      .find(({ name }) => name === resumeName)
      ?.files?.find(({ name }) => name === dataFiles[0].slug);
  }

  // What a save of the résumé commits: the PDFs its pull request already
  // has, and each PDF chosen in the form, at the address of its language.
  async function resumeFiles(api, item, dataFiles, mediaFiles) {
    const published = JSON.parse(
      await api.readFile(item.file, null, { branch: api.branch }),
    );
    const form = JSON.parse(dataFiles[0].raw);
    const sent = new Map(
      mediaFiles.map((file) => [trimSlashes(file.path), file]),
    );
    const files = new Map();
    let chosen = 0;
    for (const field of item.fields) {
      // An address of the site is a file under "public": what the field's
      // folder has before the address of that folder.
      const root = field.media_folder.slice(0, -field.public_folder.length);
      const fileAt = (address) => trimSlashes(`${root}${address}`);
      const address = published[field.name];
      const path = fileAt(address);
      if (sent.has(path)) files.set(path, sent.get(path));
      const value = form[field.name];
      if (value === address) continue;

      const label = field.label.charAt(0).toLowerCase() + field.label.slice(1);
      const file = sent.get(fileAt(value));
      if (!file) {
        throw notice(
          `o arquivo do ${label} não está mais no formulário. ` +
            'Escolha o PDF de novo.',
        );
      }
      const contents = await file.toBase64();
      if (!contents.startsWith(pdfStart)) {
        throw notice(`o ${label} precisa ser um PDF.`);
      }
      files.set(path, { path, toBase64: async () => contents });
      chosen += 1;
    }
    if (!chosen) throw notice(nothingChosen);
    return [...files.values()];
  }

  // Replaces Decap's editorialWorkflowGit: the same branch and pull request,
  // with a signed commit.
  async function persistEntry(api, dataFiles, mediaFiles, options) {
    const contentKey = api.generateContentKey(
      options.collectionName,
      dataFiles[0].slug,
    );
    const branch = `cms/${contentKey}`;
    const resume = resumeItem(options, dataFiles);
    const files = resume
      ? await resumeFiles(api, resume, dataFiles, mediaFiles)
      : [...mediaFiles, ...dataFiles];
    const additions = await Promise.all(
      files.map(async (file) => ({
        path: trimSlashes(file.newPath ?? file.path),
        contents: file.toBase64
          ? await file.toBase64()
          : await api.toBase64(file.raw),
      })),
    );
    const deletions = files
      .filter((file) => file.newPath)
      .map((file) => ({ path: trimSlashes(file.path) }));
    const message = options.commitMessage;

    if (!options.unpublished) {
      const main = await api.getDefaultBranch();
      await api.createBranch(branch, main.commit.sha);
      try {
        await commit(api, branch, main.commit.sha, message, {
          additions,
          deletions,
        });
        const pullRequest = await api.createPR(message, branch);
        await api.setPullRequestStatus(
          pullRequest,
          options.status || api.initialWorkflowStatus,
        );
      } catch (error) {
        // Left behind without its pull request, the branch would refuse the
        // next save of this entry.
        await api.deleteBranch(branch).catch(() => {});
        throw error;
      }
      return;
    }

    const pullRequest = await api.getBranchPullRequest(branch);
    const comparison = await api.getDifferences(
      api.branch,
      pullRequest.head.sha,
    );
    const diffs = await Promise.all(
      (comparison.files ?? [])
        .filter((file) => file.status !== 'removed')
        .map((file) => api.diffFromFile(file)),
    );
    // Images the entry no longer uses leave the branch, as in Decap.
    const saved = new Set(additions.map((file) => file.path));
    for (const diff of diffs) {
      if (diff.binary && !saved.has(diff.path)) {
        deletions.push({ path: diff.path });
      }
    }
    const head = await commit(api, branch, pullRequest.head.sha, message, {
      additions,
      deletions,
    });
    // Decap rebased the branch on main at every save. Merging main into it,
    // which GitHub signs, keeps the pull request current instead.
    if (comparison.behind_by > 0) {
      await updateBranch(api, pullRequest.number, head).catch(() => {});
    }
  }

  function adapt(api) {
    api.persistFiles = async (dataFiles, mediaFiles, options) => {
      if (!options.useWorkflow) throw notice(directWrite);
      return persistEntry(api, dataFiles, mediaFiles, options);
    };
    api.deleteFiles = async () => {
      throw notice(directWrite);
    };
    // When GitHub refuses a merge, Decap commits the changes straight to main.
    api.forceMergePR = async (pullRequest) => {
      throw notice(
        `o GitHub não aceitou o merge do PR #${pullRequest.number}. ` +
          'Confira os checks e tente de novo.',
      );
    };
  }

  function adaptGitHub(CMS) {
    const backend = CMS.getBackend('github');
    const create = backend.init;
    backend.init = (...args) => {
      [config] = args;
      const implementation = create(...args);
      const { authenticate, logout } = implementation;
      implementation.authenticate = async (credentials) => {
        const user = await authenticate.call(implementation, credentials);
        adapt(implementation.api);
        github = implementation.api;
        refresh();
        return user;
      };
      implementation.logout = (...rest) => {
        github = null;
        refresh();
        return logout.apply(implementation, rest);
      };
      return implementation;
    };
  }

  // Entries of the lists

  const unpublishQuestion =
    'Despublicar este item? O painel abre um PR que o marca como ' +
    'desativado. Depois de publicado, ele sai do site e continua salvo aqui ' +
    'no painel.';
  const unsavedWarning =
    ' As alterações que você não salvou neste formulário serão perdidas.';
  const alreadyHidden =
    'Este item já está desativado. Para voltar ao site, desligue ' +
    '“Desativado”, salve e publique.';
  const removalQuestion =
    'Remover este item de vez? O painel abre um PR que apaga o arquivo do ' +
    'item e as imagens que só ele usa. Depois de publicado, só o histórico ' +
    'do Git guarda uma cópia.';

  const publishRemovalQuestion =
    'Publicar a remoção agora? O item sai do site e do painel.';
  const cancelRemovalQuestion =
    'Cancelar a remoção? O PR é fechado e o item fica como está.';

  // The branches of the pull requests that remove an entry.
  const removalPrefix = 'cms-remove/';
  const removalBranch = (entry) =>
    `${removalPrefix}${entry.collection}/${entry.slug}`;

  // Where the content lives, and the copy of it the tests build with, which
  // names the same images: without one of them, that build would break.
  const contentRoots = ['content', 'tests/fixtures/content'];

  // Decap's names for the controls of the editor's toolbar, in the panel's
  // language. The fallbacks come from Decap 3.17.1; check them, and the
  // role="menuitem" of the menu's items, when updating it.
  function toolbarLabels() {
    const phrases =
      window.CMS.getLocale(config.locale)?.editor?.editorToolbar ?? {};
    return {
      unpublish: phrases.unpublish ?? 'Despublicar',
      remove: phrases.deletePublishedEntry ?? 'Excluir entrada publicada',
      save: phrases.save ?? 'Salvar',
    };
  }

  function currentRoute() {
    const route = location.hash.slice(1).split('?')[0];
    try {
      return decodeURIComponent(route);
    } catch {
      return route;
    }
  }

  // The entry on the screen, when it belongs to a list: a collection with a
  // folder and a file per entry.
  function currentEntry() {
    const match = /^\/collections\/([^/]+)\/entries\/(.+)$/.exec(
      currentRoute(),
    );
    const list =
      match &&
      config.collections.find(
        ({ name, folder }) => name === match[1] && folder,
      );
    if (!list) return null;
    const slug = match[2];
    return {
      collection: list.name,
      slug,
      path: `${trimSlashes(list.folder)}/${slug}.${list.extension ?? 'json'}`,
      label: list.label_singular ?? list.label,
    };
  }

  // The entry's file on main: a block of fields per language.
  async function readEntry(api, entry) {
    const text = await api.readFile(entry.path, null, { branch: api.branch });
    return JSON.parse(text);
  }

  // A JSON file as Decap writes it.
  const serialize = (data) => `${JSON.stringify(data, null, 2)}\n`;

  // Asks before an action. What the form holds and was not saved does not go
  // along, and "Salvar" is only enabled when there is something like that.
  function ask(question) {
    const { save } = toolbarLabels();
    const unsaved = [...document.querySelectorAll('button')].some(
      (button) => button.textContent.trim() === save && !button.disabled,
    );
    return window.confirm(unsaved ? question + unsavedWarning : question);
  }

  // Marks the entry as hidden in its pull request, the one a save in the
  // editor opens, ready to publish. The answer says the page is loading again.
  async function unpublishEntry(api, entry) {
    const data = await readEntry(api, entry);
    const { locales, default_locale: main = locales[0] } = config.i18n;
    if (data[main]?.hidden) {
      showNotice(alreadyHidden, 'info');
      return false;
    }
    if (!ask(unpublishQuestion)) return false;
    showNotice('Abrindo o PR que desativa o item…', 'busy');
    // The same in every language, as the field is in config.yml.
    for (const language of locales) {
      if (data[language]) data[language] = { ...data[language], hidden: true };
    }
    await persistEntry(
      api,
      [{ path: entry.path, slug: entry.slug, raw: serialize(data) }],
      [],
      {
        collectionName: entry.collection,
        commitMessage: `chore(conteúdo): desativa "${entry.slug}" em ${entry.label}`,
        status: 'pending_publish',
      },
    );
    // Decap reads the entry again, now with its pull request.
    location.reload();
    return true;
  }

  // The images of an entry that leave with it: the ones on main that no other
  // file of the content, or of the tests' copy of it, names in any way, as
  // the value of a field or as a link in a text. When one of the two folders
  // cannot be read, no image leaves.
  async function exclusiveImages(api, entry, data) {
    const named = new Set();
    JSON.stringify(data, (key, value) => {
      if (typeof value === 'string' && value.startsWith('/images/')) {
        named.add(value);
      }
      return value;
    });
    const images = [...named].sort();
    if (!images.length) return [];

    const [content, copy] = contentRoots;
    const variables = {
      owner: api.originRepoOwner,
      name: api.originRepoName,
      content: `${api.branch}:${content}`,
      copy: `${api.branch}:${copy}`,
    };
    images.forEach((image, index) => {
      variables[`image${index}`] = `${api.branch}:public${image}`;
    });
    const aliases = images.map((image, index) => `image${index}`);
    const { repository } = await graphql(
      api,
      `query ($owner: String!, $name: String!, $content: String!, $copy: String!, ${aliases.map((alias) => `$${alias}: String!`).join(', ')}) {
        repository(owner: $owner, name: $name) {
          content: object(expression: $content) { ...files }
          copy: object(expression: $copy) { ...files }
          ${aliases.map((alias) => `${alias}: object(expression: $${alias}) { oid }`).join(' ')}
        }
      }
      fragment files on Tree {
        entries { name object { ... on Tree { entries { name object { ... on Blob { text } } } } } }
      }`,
      variables,
    );
    if (!repository.content?.entries || !repository.copy?.entries) return [];

    const others = [];
    for (const [root, tree] of [
      [content, repository.content],
      [copy, repository.copy],
    ]) {
      for (const folder of tree.entries) {
        for (const file of folder.object?.entries ?? []) {
          if (`${root}/${folder.name}/${file.name}` !== entry.path) {
            others.push(file.object?.text ?? '');
          }
        }
      }
    }
    return images
      .filter(
        (image, index) =>
          repository[aliases[index]] &&
          !others.some((text) => text.includes(image)),
      )
      .map((image) => `public${image}`);
  }

  // The message config.yml gives to a deletion, as Decap would fill it.
  function removalTitle(entry) {
    const template =
      config.backend.commit_messages?.delete ??
      'Delete {{collection}} “{{slug}}”';
    const values = {
      slug: entry.slug,
      collection: entry.label,
      path: entry.path,
    };
    return template.replace(
      /{{\s*(\w+)\s*}}/g,
      (field, name) => values[name] ?? field,
    );
  }

  // Opens the pull request that deletes the entry's file and its images. The
  // entry stays as it is until that pull request is published.
  async function requestRemoval(api, entry) {
    const branch = removalBranch(entry);
    const [open] = await readPullRequests(api, branch);
    if (open) {
      showNotice(
        `Já existe uma remoção aberta para este item: PR #${open.number}.`,
        'info',
      );
      return false;
    }
    if (!ask(removalQuestion)) return false;
    showNotice('Abrindo o PR de remoção…', 'busy');
    const data = await readEntry(api, entry);
    const paths = [entry.path, ...(await exclusiveImages(api, entry, data))];
    const title = removalTitle(entry);
    const main = await api.getDefaultBranch();
    await api.createBranch(branch, main.commit.sha);
    try {
      await commit(api, branch, main.commit.sha, title, {
        additions: [],
        deletions: paths.map((path) => ({ path })),
      });
      await api.request(`${api.originRepoURL}/pulls`, {
        method: 'POST',
        body: JSON.stringify({
          title,
          body: `Remoção pedida no painel de conteúdo.\n\nApaga:\n${paths.map((path) => `- \`${path}\``).join('\n')}`,
          head: await api.getHeadReference(branch),
          base: api.branch,
        }),
      });
    } catch (error) {
      await api.deleteBranch(branch).catch(() => {});
      throw error;
    }
    refresh();
    return false;
  }

  const actions = {
    unpublish: { run: unpublishEntry, failure: 'Não consegui despublicar' },
    remove: { run: requestRemoval, failure: 'Não consegui abrir a remoção' },
  };

  // One action at a time: a second click while the first works is ignored.
  let working = false;

  // Runs a task of the panel's and says why when it fails. A task answers
  // true when the page is loading again.
  async function perform(failure, task) {
    if (working) return;
    working = true;
    clearNotice();
    let leaving = false;
    try {
      leaving = await task();
    } catch (error) {
      showNotice(`${failure}: ${error.message}`, 'error');
    }
    if (leaving) return;
    working = false;
    if (flash?.tone === 'busy') clearNotice();
  }

  function act(name) {
    const entry = currentEntry();
    if (!entry) return;
    perform(actions[name].failure, () => actions[name].run(github, entry));
  }

  // The action a click or a key asks for, on one of Decap's controls.
  function askedAction(event) {
    if (!github || !config) return null;
    const item = event.target.closest?.('[role="menuitem"]');
    if (item) {
      if (item.textContent.trim() !== toolbarLabels().unpublish) return null;
      // Arrows, Escape and Tab still move around the menu.
      if (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) {
        return null;
      }
      return { name: 'unpublish', menu: item };
    }
    // A key on a button becomes a click of its own.
    const button = event.type === 'click' && event.target.closest?.('button');
    if (button && button.textContent.trim() === toolbarLabels().remove) {
      return { name: 'remove' };
    }
    return null;
  }

  // Decap never sees these clicks and keys: its own actions would commit to
  // main.
  function takeOver(event) {
    const asked = askedAction(event);
    if (!asked || !currentEntry()) return;
    event.preventDefault();
    event.stopPropagation();
    // The menu closes, as it does after a choice.
    asked.menu?.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        keyCode: 27,
        bubbles: true,
      }),
    );
    act(asked.name);
  }

  // Status

  const statusQuery = `query ($owner: String!, $name: String!, $base: String!, $head: String) {
    repository(owner: $owner, name: $name) {
      pullRequests(states: OPEN, baseRefName: $base, headRefName: $head, first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) {
        nodes {
          number
          title
          url
          headRefName
          headRefOid
          isCrossRepository
          mergeStateStatus
          commits(last: 1) {
            nodes {
              commit {
                statusCheckRollup {
                  contexts(first: 50) {
                    nodes {
                      __typename
                      ... on CheckRun { name status conclusion detailsUrl }
                      ... on StatusContext { context state targetUrl }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }`;

  // Conclusions of check runs and states of commit statuses. The others,
  // like FAILURE, ERROR, CANCELLED and TIMED_OUT, are failures.
  const outcomes = {
    SUCCESS: 'success',
    NEUTRAL: 'skipped',
    SKIPPED: 'skipped',
    PENDING: 'pending',
    EXPECTED: 'pending',
  };

  // Netlify names its checks "<check> - <site>", and its deploy status
  // "netlify/<site>/deploy-preview".
  function checkName(name) {
    return /^netlify\/[^/]+\/deploy-preview$/.test(name)
      ? 'Deploy Preview'
      : name.replace(/ - [\w.-]+$/, '');
  }

  // The integrations that report checks choose their links.
  const webLink = (url) => (url?.startsWith('https://') ? url : undefined);

  function readCheck(node) {
    if (node.__typename === 'StatusContext') {
      return {
        name: checkName(node.context),
        url: webLink(node.targetUrl),
        state: outcomes[node.state] ?? 'failure',
      };
    }
    const result = node.status === 'COMPLETED' ? node.conclusion : 'PENDING';
    return {
      name: checkName(node.name),
      url: webLink(node.detailsUrl),
      state: outcomes[result] ?? 'failure',
    };
  }

  function describe(pullRequest) {
    const contexts =
      pullRequest.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ??
      [];
    const checks = contexts
      .map(readCheck)
      .sort((a, b) => a.name.localeCompare(b.name));
    const failed = checks.filter((check) => check.state === 'failure');
    const merge = pullRequest.mergeStateStatus;
    let state = 'green';
    if (merge === 'DIRTY') state = 'conflict';
    else if (merge === 'BEHIND') state = 'behind';
    else if (failed.length) state = 'failure';
    // BLOCKED with every check done means a required check hasn't started.
    else if (
      checks.some((check) => check.state === 'pending') ||
      !['CLEAN', 'HAS_HOOKS'].includes(merge)
    ) {
      state = 'pending';
    }
    const title = pullRequest.title.replace(/^\w+(\([^)]*\))?!?:\s*/, '');
    return {
      number: pullRequest.number,
      title: title.charAt(0).toUpperCase() + title.slice(1),
      url: pullRequest.url,
      branch: pullRequest.headRefName,
      head: pullRequest.headRefOid,
      checks,
      failed: failed.map((check) => check.name),
      preview: checks.find(
        (check) => check.name === 'Deploy Preview' && check.state === 'success',
      )?.url,
      state,
      // What publishing it does: it changes an entry, or removes one.
      kind: pullRequest.headRefName.startsWith(removalPrefix)
        ? 'removal'
        : 'edit',
    };
  }

  async function readPullRequests(api, branch) {
    const data = await graphql(api, statusQuery, {
      owner: api.originRepoOwner,
      name: api.originRepoName,
      base: api.branch,
      head: branch,
    });
    // A pull request from a fork can have any branch name, and anything in
    // it: only the ones of this repository's own branches are the panel's.
    return data.repository.pullRequests.nodes
      .filter(
        ({ headRefName, isCrossRepository }) =>
          !isCrossRepository &&
          (headRefName.startsWith('cms/') ||
            headRefName.startsWith(removalPrefix)),
      )
      .map(describe);
  }

  const joinNames = (names) =>
    names.length > 1
      ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`
      : names[0];

  function failureText(pullRequest) {
    const names = joinNames(pullRequest.failed);
    return pullRequest.failed.length > 1
      ? `os checks ${names} falharam`
      : `o check ${names} falhou`;
  }

  // Why a pull request cannot be published yet. Nothing, when it can.
  function whyNot(pullRequest) {
    const { checks, kind, number, state } = pullRequest;
    if (state === 'green') return '';
    const running = checks.some((check) => check.state === 'pending');
    const reasons = {
      pending:
        running || !checks.length
          ? `os checks do PR #${number} ainda estão rodando. Publique quando tudo ficar verde.`
          : `o GitHub ainda não liberou o merge do PR #${number}. Tente de novo em instantes.`,
      failure: `${failureText(pullRequest)} no PR #${number}. Veja o motivo no GitHub.`,
      behind: `o PR #${number} está atrás da main. Atualize pelo quadro de status do GitHub e espere os checks.`,
      conflict:
        kind === 'removal'
          ? `o PR #${number} tem conflitos com a main. Cancele a remoção e peça de novo.`
          : `o PR #${number} tem conflitos com a main. Resolva no GitHub.`,
    };
    return reasons[state];
  }

  async function guardPublish({ entry }) {
    if (!github) return;
    const branch = `cms/${github.generateContentKey(entry.get('collection'), entry.get('slug'))}`;
    let pullRequest;
    try {
      [pullRequest] = await readPullRequests(github, branch);
    } catch (error) {
      throw notice(
        `não consegui conferir os checks no GitHub (${error.message}). Tente de novo.`,
      );
    }
    if (!pullRequest) throw notice('não encontrei o PR deste item no GitHub.');
    const reason = whyNot(pullRequest);
    if (reason) {
      refresh();
      throw notice(reason);
    }
  }

  // Publishes a removal: the same merge as "Publicar", which Decap cannot do
  // for a pull request that is not an entry of its workflow.
  async function publishRemoval(shown) {
    // The card may be out of date, so GitHub answers again first.
    const pullRequests = await readView(github, view);
    render(pullRequests);
    schedule(pendingRefresh);
    const pullRequest = pullRequests.find(
      ({ number }) => number === shown.number,
    );
    if (!pullRequest) throw new Error('não encontrei o PR no GitHub.');
    const reason = whyNot(pullRequest);
    if (reason) {
      showNotice(`Ainda não dá para publicar: ${reason}`, 'info');
      return false;
    }
    if (!window.confirm(publishRemovalQuestion)) return false;
    showNotice('Publicando a remoção…', 'busy');
    // A merge GitHub refuses stops there: forceMergePR is a notice here.
    await github.mergePR({
      number: pullRequest.number,
      head: { sha: pullRequest.head },
    });
    await github.deleteBranch(pullRequest.branch).catch(() => {});
    // Decap still lists the entry: the page loads again, on the list when it
    // was on the entry that is gone.
    if (view.branch) {
      const [list] = pullRequest.branch.slice(removalPrefix.length).split('/');
      location.hash = `#/collections/${list}`;
    }
    location.reload();
    return true;
  }

  async function cancelRemoval(pullRequest) {
    if (!window.confirm(cancelRemovalQuestion)) return false;
    showNotice('Cancelando a remoção…', 'busy');
    await github.closePR(pullRequest.number);
    await github.deleteBranch(pullRequest.branch).catch(() => {});
    refresh();
    return false;
  }

  // The card

  const stateLabels = {
    green: 'tudo verde',
    pending: 'checks rodando',
    failure: 'check falhou',
    behind: 'desatualizado',
    conflict: 'com conflito',
  };
  const checkLabels = {
    success: 'passou',
    skipped: 'ignorado',
    pending: 'rodando',
    failure: 'falhou',
  };
  const severity = ['green', 'pending', 'behind', 'failure', 'conflict'];
  // The dot of a card that only has a notice.
  const noticeStates = { busy: 'pending', info: 'behind', error: 'failure' };

  function summary(pullRequest) {
    const { checks, state } = pullRequest;
    const removal = pullRequest.kind === 'removal';
    const done = checks.filter((check) => check.state !== 'pending').length;
    const wait = `“${removal ? 'Publicar remoção' : 'Publicar'}” libera quando tudo ficar verde.`;
    switch (state) {
      case 'green':
        return removal
          ? 'Tudo verde: pode publicar a remoção.'
          : 'Tudo verde: pode publicar.';
      case 'failure': {
        const text = failureText(pullRequest);
        return `${text.charAt(0).toUpperCase()}${text.slice(1)}. Veja o motivo no GitHub.`;
      }
      case 'behind':
        return 'A main mudou depois deste PR. Atualize para os checks rodarem de novo.';
      case 'conflict':
        return removal
          ? 'Este PR tem conflitos com a main: o item mudou depois do pedido. Cancele a remoção e peça de novo.'
          : 'Este PR tem conflitos com a main. Resolva no GitHub.';
      default:
        if (!checks.length) return `Esperando os checks começarem. ${wait}`;
        if (done === checks.length)
          return `Esperando o GitHub liberar o merge. ${wait}`;
        return `${done} de ${checks.length} checks prontos. ${wait}`;
    }
  }

  function h(tag, attributes, ...children) {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (value === undefined || value === false) continue;
      if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
      else element.setAttribute(name, value === true ? '' : value);
    }
    element.append(...children.flat().filter((child) => child || child === 0));
    return element;
  }

  const link = (href, text) =>
    h('a', { href, target: '_blank', rel: 'noreferrer' }, text);

  const card = h('section', {
    class: 'pr-status',
    'aria-label': 'Status no GitHub',
    hidden: true,
  });
  // Tells screen readers when the entry's pull request changes state.
  const announcer = h('p', { class: 'pr-status-live', role: 'status' });
  // The "Publicar" buttons of pull requests that aren't green look disabled,
  // and a click on one opens the card instead of publishing.
  const lock = h('style', { id: 'pr-status-lock' });
  let locked = '';

  let collapsed = false;
  try {
    collapsed = localStorage.getItem('pr-status-collapsed') === '1';
  } catch {}

  let timer = 0;
  let request = 0;
  let shown = '';
  let view = null;
  let last = null;
  // What the panel says about an action of its own: that it is working, that
  // there is nothing to do, or why it failed.
  let flash = null;

  function currentView() {
    const route = currentRoute();
    const entry = /^\/collections\/([^/]+)\/entries\/(.+)$/.exec(route);
    if (entry) {
      const listed = currentEntry();
      return {
        branch: `cms/${github.generateContentKey(entry[1], entry[2])}`,
        // Only an entry of a list can have a removal waiting.
        removal: listed ? removalBranch(listed) : null,
      };
    }
    return /^\/workflow(\/|$)/.test(route) ? { branch: null } : null;
  }

  // The pull requests of a page: the two an entry can have, or every one of
  // the panel's on the workflow page.
  async function readView(api, { branch, removal }) {
    if (!branch) return readPullRequests(api, null);
    const heads = [branch, removal].filter(Boolean);
    const found = await Promise.all(
      heads.map((head) => readPullRequests(api, head)),
    );
    return found.flat();
  }

  function hide() {
    card.hidden = true;
    locked = '';
    lock.textContent = '';
    announcer.textContent = '';
    shown = '';
  }

  function lockPublishing(pullRequests) {
    locked = pullRequests
      .filter(({ kind, state }) => kind === 'edit' && state !== 'green')
      .map((pullRequest) => {
        if (view.branch) return editorPublishButton;
        const { collection, slug } = github.parseContentKey(
          pullRequest.branch.slice('cms/'.length),
        );
        // The cards link to the entry with "?ref=workflow".
        const href = `#/collections/${collection}/entries/${slug}`;
        const exact = CSS.escape(href);
        const withQuery = CSS.escape(href + '?');
        return `${workflowCard}:has(a[href="${exact}"], a[href^="${withQuery}"]) ${workflowPublishButton}`;
      })
      .join(', ');
    lock.textContent = locked
      ? `${locked} { opacity: 0.45; cursor: not-allowed; }`
      : '';
  }

  // Opens the card and takes the eye, and the keyboard, to it.
  function bringForward() {
    collapsed = false;
    render(last?.pullRequests ?? [], last?.failure);
    card.querySelector('.pr-status__toggle').focus();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      card.animate(
        [
          { outline: '3px solid rgba(58, 105, 199, 0.7)', outlineOffset: '0' },
          { outline: '3px solid rgba(58, 105, 199, 0)', outlineOffset: '10px' },
        ],
        { duration: 700, easing: 'ease-out' },
      );
    }
  }

  function stopLockedPublish(event) {
    if (!locked || !event.target.closest?.(locked)) return;
    event.preventDefault();
    event.stopPropagation();
    bringForward();
  }

  // The card shows a notice even with no pull request to show.
  function showNotice(text, tone) {
    flash = { text, tone };
    if (tone === 'busy') render(last?.pullRequests ?? [], last?.failure);
    else bringForward();
  }

  function clearNotice() {
    if (!flash) return;
    flash = null;
    render(last?.pullRequests ?? [], last?.failure);
  }

  async function updateWithMain(pullRequest, button) {
    button.disabled = true;
    button.textContent = 'Atualizando…';
    try {
      await updateBranch(github, pullRequest.number, pullRequest.head);
      schedule(3000);
    } catch {
      button.disabled = false;
      button.textContent = 'Não deu certo. Tentar de novo';
    }
  }

  // The buttons of a removal. "Publicar remoção" looks blocked until the pull
  // request is green, and a click on it then only says why.
  function removalButtons(pullRequest) {
    return [
      h(
        'button',
        {
          type: 'button',
          class: 'pr-status__publish',
          'aria-disabled': String(pullRequest.state !== 'green'),
          onclick: () =>
            perform('Não consegui publicar a remoção', () =>
              publishRemoval(pullRequest),
            ),
        },
        'Publicar remoção',
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'pr-status__cancel',
          onclick: () =>
            perform('Não consegui cancelar a remoção', () =>
              cancelRemoval(pullRequest),
            ),
        },
        'Cancelar remoção',
      ),
    ];
  }

  // An entry's page shows the checks of its pull requests, and several pull
  // requests on a page are told apart by their names.
  function pullRequestBlock(pullRequest, named) {
    const detailed = Boolean(view.branch);
    const removal = pullRequest.kind === 'removal';
    return h(
      'article',
      { class: 'pr-status__pr', 'data-state': pullRequest.state },
      named &&
        h(
          'h3',
          { class: 'pr-status__name' },
          removal && h('span', { class: 'pr-status__kind' }, 'Remoção'),
          link(pullRequest.url, `#${pullRequest.number} ${pullRequest.title}`),
        ),
      h('p', { class: 'pr-status__summary' }, summary(pullRequest)),
      detailed &&
        h(
          'ul',
          { class: 'pr-status__checks' },
          pullRequest.checks.map((check) =>
            h(
              'li',
              { 'data-state': check.state },
              h('span', { class: 'pr-status__dot', 'aria-hidden': 'true' }),
              check.url ? link(check.url, check.name) : h('span', {}, check.name),
              h('span', { class: 'pr-status__result' }, checkLabels[check.state]),
            ),
          ),
        ),
      h(
        'p',
        { class: 'pr-status__actions' },
        removal && removalButtons(pullRequest),
        detailed &&
          !named &&
          link(pullRequest.url, `Abrir o PR #${pullRequest.number}`),
        pullRequest.preview && link(pullRequest.preview, 'Ver a prévia'),
        pullRequest.state === 'behind' &&
          h(
            'button',
            {
              type: 'button',
              onclick: (event) => updateWithMain(pullRequest, event.currentTarget),
            },
            'Atualizar com a main',
          ),
      ),
    );
  }

  function render(pullRequests, failure) {
    last = { pullRequests, failure };
    // A notice is about the pull requests it was shown with: when they
    // change, it has been answered. Work in progress ends by itself.
    if (flash && flash.tone !== 'busy') {
      const about = JSON.stringify(pullRequests);
      flash.about ??= about;
      if (flash.about !== about) flash = null;
    }
    const key = JSON.stringify([
      view,
      pullRequests,
      failure?.message,
      collapsed,
      flash,
    ]);
    if (key === shown) return;
    if (!pullRequests.length && !failure && !flash) {
      hide();
      return;
    }
    shown = key;
    lockPublishing(pullRequests);

    const worst = pullRequests.reduce(
      (state, pullRequest) =>
        severity.indexOf(pullRequest.state) > severity.indexOf(state)
          ? pullRequest.state
          : state,
      'green',
    );
    let title = `PRs abertos · ${pullRequests.length}`;
    let announcement = '';
    let dot = worst;
    if (failure) {
      title = 'GitHub sem resposta';
      dot = 'failure';
    } else if (!pullRequests.length) {
      title = flash.tone === 'busy' ? 'Aguarde…' : 'Aviso do painel';
      dot = noticeStates[flash.tone];
    } else if (view.branch && pullRequests.length === 1) {
      const [{ kind, number }] = pullRequests;
      const removal = kind === 'removal' ? 'Remoção' : '';
      title = `${removal && `${removal} · `}PR #${number} · ${stateLabels[worst]}`;
      announcement = `${removal && `${removal}, `}PR #${number}: ${stateLabels[worst]}`;
    }
    const named = !view.branch || pullRequests.length > 1;
    // A notice that is not work in progress interrupts, as an alert.
    if (flash?.tone === 'busy') announcement = flash.text;
    announcer.textContent = announcement;

    const toggle = h(
      'button',
      {
        class: 'pr-status__toggle',
        type: 'button',
        'aria-expanded': String(!collapsed),
        'aria-controls': 'pr-status-body',
        onclick: () => {
          collapsed = !collapsed;
          try {
            localStorage.setItem('pr-status-collapsed', collapsed ? '1' : '0');
          } catch {}
          render(pullRequests, failure);
        },
      },
      h('span', {
        class: 'pr-status__dot',
        'data-state': dot,
        'aria-hidden': 'true',
      }),
      h('span', { class: 'pr-status__title' }, title),
      h('span', { class: 'pr-status__chevron', 'aria-hidden': 'true' }),
    );
    const body = h(
      'div',
      { class: 'pr-status__body', id: 'pr-status-body', hidden: collapsed },
      flash &&
        h(
          'p',
          {
            class: 'pr-status__notice',
            'data-tone': flash.tone,
            role: flash.tone === 'busy' ? undefined : 'alert',
          },
          flash.text,
        ),
      failure
        ? [
            h(
              'p',
              { class: 'pr-status__summary' },
              'Não consegui ler o status dos PRs no GitHub.',
            ),
            h(
              'p',
              { class: 'pr-status__actions' },
              h('button', { type: 'button', onclick: refresh }, 'Tentar de novo'),
            ),
          ]
        : pullRequests.map((pullRequest) =>
            pullRequestBlock(pullRequest, named),
          ),
    );
    card.replaceChildren(toggle, body);
    card.hidden = false;
  }

  async function refresh() {
    clearTimeout(timer);
    const next = github && currentView();
    if (JSON.stringify(next) !== JSON.stringify(view)) {
      view = next;
      flash = null;
      hide();
    }
    if (!view || document.hidden) return;
    const id = ++request;
    try {
      const pullRequests = await readView(github, view);
      if (id !== request) return;
      render(pullRequests);
      schedule(
        pullRequests.some((pullRequest) => pullRequest.state === 'pending')
          ? pendingRefresh
          : settledRefresh,
      );
    } catch (error) {
      if (id !== request) return;
      render([], error);
      schedule(settledRefresh);
    }
  }

  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(refresh, delay);
  }

  // The link to the invoice generator, at the end of Decap's menu. The menu
  // exists only after the login, and is found by its link to the workflow,
  // whose look the new one takes.
  function addInvoiceLink() {
    const workflow = document.querySelector('header nav a[href="#/workflow"]');
    const menu = workflow?.closest('ul');
    if (!menu || menu.querySelector('.invoice-link')) return;
    // A copy of that link, icon included, with another drawing.
    const item = workflow.cloneNode(true);
    item.href = '/admin/invoice';
    item.classList.remove('header-link-active');
    item.removeAttribute('aria-current');
    item
      .querySelector('path')
      ?.setAttribute(
        'd',
        'M6 3h8l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5c0-1.1.9-2 2-2Zm7 1.5V9h4.5L13 4.5ZM7 12v1.6h9V12H7Zm0 4v1.6h6V16H7Z',
      );
    item.lastChild.textContent = 'Invoices';
    menu.append(h('li', { class: 'invoice-link' }, item));
  }

  window.addEventListener('DOMContentLoaded', () => {
    const { CMS } = window;
    if (!CMS) return;
    adaptGitHub(CMS);
    CMS.registerEventListener({ name: 'prePublish', handler: guardPublish });
    // A save starts the checks again; a publish closes the pull request.
    CMS.registerEventListener({
      name: 'postSave',
      handler: () => schedule(3000),
    });
    CMS.registerEventListener({
      name: 'postPublish',
      handler: () => schedule(1000),
    });
    CMS.init();
    document.head.append(lock);
    document.body.append(card, announcer);
    new MutationObserver(addInvoiceLink).observe(document.body, {
      childList: true,
      subtree: true,
    });
    window.addEventListener('hashchange', refresh);
    document.addEventListener('visibilitychange', refresh);
    // Before Decap's own handlers, which React attaches to its root.
    document.addEventListener('click', stopLockedPublish, true);
    document.addEventListener('click', takeOver, true);
    document.addEventListener('keydown', takeOver, true);
  });
})();
