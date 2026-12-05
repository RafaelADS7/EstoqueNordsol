'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

const API = `${(process.env.NEXT_PUBLIC_API_URL || 'https://estoquenordsol.onrender.com').replace(/\/+$/, '')}/api`;

type ID = number | string;
type ListaAPI<T> = T[] | { results: T[]; next?: string | null };

type Produto = { id: ID; nome: string; unidade?: string };
type ItemOS = { produto: ID; produto_nome?: string; quantidade_saida: number | string };
type OrdemServico = {
  id: ID;
  numero_os: string;
  cliente?: string | null;
  data_programada?: string | null;
  status: string;
  itens?: ItemOS[];
};

type Bitola = '4mm' | '6mm' | '6mm 1kV' | '10mm' | '10mm 1kV' | '16mm' | '16mm 1kV';
const COLUNAS: Bitola[] = ['4mm', '6mm', '6mm 1kV', '10mm', '10mm 1kV', '16mm', '16mm 1kV'];

const dataLocal = (data: Date) =>
  `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;

const inicioSemana = (data: Date) => {
  const inicio = new Date(data.getFullYear(), data.getMonth(), data.getDate());
  inicio.setDate(inicio.getDate() - ((inicio.getDay() + 6) % 7));
  return inicio;
};

const adicionarDias = (data: Date, dias: number) => {
  const copia = new Date(data);
  copia.setDate(copia.getDate() + dias);
  return copia;
};

const exibirData = (data: Date) => data.toLocaleDateString('pt-BR');
const exibirMes = (data: Date) => data.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
const comecoDoMes = (data: Date) => new Date(data.getFullYear(), data.getMonth(), 1);
const mudarMes = (data: Date, deslocamento: number) =>
  new Date(data.getFullYear(), data.getMonth() + deslocamento, 1);
const exibirQuantidade = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

function identificarCabo(nomeOriginal: string): Bitola | null {
  // Só conta produtos identificados como cabo, não conectores/disjuntores/etc.
  const nome = nomeOriginal.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (!/\bcabo\b/.test(nome)) return null;

  // Aceita "6mm", "6 mm" e "6mm²"; evita confundir 6mm com 16mm.
  const match = nome.match(/(?:^|[^\d])(4|6|10|16)\s*mm(?:\s*(?:2|²))?(?!\d)/i);
  if (!match) return null;

  const bitola = match[1];
  const umKv = /(?:\b1\s*k\s*v\b|\b0[,.]6\s*\/\s*1\s*k\s*v\b|\b1000\s*v\b)/i.test(nome);

  if (bitola === '4') return '4mm';
  if (bitola === '6') return umKv ? '6mm 1kV' : '6mm';
  if (bitola === '10') return umKv ? '10mm 1kV' : '10mm';
  return umKv ? '16mm 1kV' : '16mm';
}

async function buscarTodos<T>(endpoint: string): Promise<T[]> {
  // Suporta APIs DRF paginadas e não paginadas.
  const itens: T[] = [];
  let proxima: string | null = `${API}${endpoint}`;
  let paginas = 0;

  while (proxima) {
    if (++paginas > 100) throw new Error('A consulta ultrapassou o limite de páginas.');
    const urlAtual: string = proxima;
    const resposta: Response = await fetch(urlAtual, { cache: 'no-store' });
    if (!resposta.ok) throw new Error(`Erro HTTP ${resposta.status} ao consultar ${endpoint}`);
    const dados: ListaAPI<T> = await resposta.json();
    if (Array.isArray(dados)) {
      itens.push(...dados);
      break;
    }
    if (!Array.isArray(dados.results)) throw new Error('Formato inesperado da API.');
    itens.push(...dados.results);
    proxima = dados.next ? new URL(dados.next, urlAtual).toString() : null;
  }
  return itens;
}

export default function ResultadosPage() {
  const [semana, setSemana] = useState(() => inicioSemana(new Date()));
  const [mes, setMes] = useState(() => comecoDoMes(new Date()));
  const [ordens, setOrdens] = useState<OrdemServico[]>([]);
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const [dadosOS, dadosProdutos] = await Promise.all([
        buscarTodos<OrdemServico>('/ordens-servico/'),
        buscarTodos<Produto>('/produtos/'),
      ]);
      setOrdens(dadosOS);
      setProdutos(dadosProdutos);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao carregar resultados.');
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => { void carregar(); }, [carregar]);

  const fimSemana = useMemo(() => adicionarDias(semana, 4), [semana]);
  // Sábado e domingo pertencem ao relatório da semana iniciada na segunda anterior.
  const fimSemanaInclusivo = useMemo(() => adicionarDias(semana, 6), [semana]);
  const produtosPorId = useMemo(() => new Map(produtos.map(p => [String(p.id), p])), [produtos]);

  // Uma única classificação de cabos para os relatórios semanal e mensal.
  const linhasBase = useMemo(() => ordens
    .filter(os => ['RUA', 'FINALIZADA'].includes(os.status))
    .map(os => {
      const quantidades = Object.fromEntries(COLUNAS.map(c => [c, 0])) as Record<Bitola, number>;
      for (const item of os.itens ?? []) {
        const produto = produtosPorId.get(String(item.produto));
        const coluna = identificarCabo(produto?.nome ?? item.produto_nome ?? '');
        const quantidade = Number(item.quantidade_saida);
        if (coluna && Number.isFinite(quantidade) && quantidade > 0) {
          quantidades[coluna] += quantidade;
        }
      }
      return {
        id: os.id,
        numero: os.numero_os,
        cliente: os.cliente?.trim() || 'Cliente não informado',
        data: os.data_programada?.slice(0, 10) ?? '',
        quantidades,
      };
    })
    .filter(linha => COLUNAS.some(coluna => linha.quantidades[coluna] > 0))
    .sort((a, b) => a.cliente.localeCompare(b.cliente, 'pt-BR')),
  [ordens, produtosPorId]);

  const linhas = useMemo(() => {
    const inicio = dataLocal(semana);
    const fim = dataLocal(fimSemanaInclusivo);
    return linhasBase.filter(linha => linha.data >= inicio && linha.data <= fim);
  }, [linhasBase, semana, fimSemanaInclusivo]);

  const linhasMes = useMemo(() => {
    const prefixo = dataLocal(mes).slice(0, 7);
    return linhasBase.filter(linha => linha.data.startsWith(prefixo));
  }, [linhasBase, mes]);

  const somarCabos = (lista: typeof linhasBase) => {
    const soma = Object.fromEntries(COLUNAS.map(c => [c, 0])) as Record<Bitola, number>;
    for (const linha of lista) {
      for (const coluna of COLUNAS) soma[coluna] += linha.quantidades[coluna];
    }
    return soma;
  };

  const totais = somarCabos(linhas);
  const totaisMes = somarCabos(linhasMes);
  const geralMes = COLUNAS.reduce((acumulado, coluna) => acumulado + totaisMes[coluna], 0);

  return (
    <div className="w-full space-y-5 p-4 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#0a1f3e]">Resultados</h1>
          <p className="text-sm text-gray-600">Relatório semanal de cabos por cliente e Ordem de Serviço</p>
        </div>
        <button type="button" onClick={() => void carregar()} disabled={carregando}
          className="rounded-lg bg-[#0a1f3e] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {carregando ? 'Carregando...' : 'Atualizar'}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Semana (segunda a sexta; sábado e domingo incluídos)</p>
          <p className="text-lg font-bold text-[#0a1f3e]">{exibirData(semana)} a {exibirData(fimSemana)}</p>
          <p className="text-xs text-gray-500">O.S. de sábado ({exibirData(adicionarDias(semana, 5))}) e domingo ({exibirData(fimSemanaInclusivo)}) entram nesta mesma semana.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setSemana(s => adicionarDias(s, -7))}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm hover:bg-gray-100">← Anterior</button>
          <button type="button" onClick={() => setSemana(inicioSemana(new Date()))}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm hover:bg-gray-100">Esta semana</button>
          <button type="button" onClick={() => setSemana(s => adicionarDias(s, 7))}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm hover:bg-gray-100">Próxima →</button>
        </div>
      </div>

      {erro && <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-700">{erro}</div>}

      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
        <table className="w-full min-w-[950px] border-collapse text-sm">
          <thead className="bg-[#0a1f3e] text-white">
            <tr>
              <th className="px-3 py-4 text-left">Nome completo (cliente)</th>
              <th className="px-3 py-4 text-left">O.S.</th>
              {COLUNAS.map(coluna => <th key={coluna} className="px-3 py-4 text-center">{coluna}</th>)}
            </tr>
          </thead>
          <tbody>
            {carregando ? (
              <tr><td colSpan={COLUNAS.length + 2} className="p-8 text-center text-gray-500">Carregando relatório...</td></tr>
            ) : linhas.length === 0 ? (
              <tr><td colSpan={COLUNAS.length + 2} className="p-8 text-center text-gray-500">Nenhuma O.S. com cabos encontrada nesta semana.</td></tr>
            ) : linhas.map(linha => (
              <tr key={String(linha.id)} className="border-t border-gray-200 hover:bg-gray-50">
                <td className="px-3 py-3 font-medium">{linha.cliente}</td>
                <td className="px-3 py-3">{linha.numero}</td>
                {COLUNAS.map(coluna => <td key={coluna} className="px-3 py-3 text-center tabular-nums">
                  {linha.quantidades[coluna] ? exibirQuantidade(linha.quantidades[coluna]) : '—'}
                </td>)}
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-[#0a1f3e] bg-blue-50 font-bold text-[#0a1f3e]">
            <tr>
              <td className="px-3 py-4">TOTAL DA SEMANA</td>
              <td className="px-3 py-4">{linhas.length} O.S.</td>
              {COLUNAS.map(coluna => <td key={coluna} className="px-3 py-4 text-center tabular-nums">{exibirQuantidade(totais[coluna])}</td>)}
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Balanço mensal completo, independente da semana selecionada. */}
      <section className="space-y-4 border-t border-gray-200 pt-6" aria-label="Balanço mensal de cabos">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold text-[#0a1f3e]">Balanço Mensal</h2>
            <p className="text-sm text-gray-600">Todas as O.S. do mês, de 1º ao último dia</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setMes(m => mudarMes(m, -1))}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm hover:bg-gray-100">← Mês anterior</button>
            <span className="min-w-[145px] text-center text-sm font-bold capitalize text-[#0a1f3e]">
              {exibirMes(mes)}
            </span>
            <button type="button" onClick={() => setMes(m => mudarMes(m, 1))}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm hover:bg-gray-100">Próximo mês →</button>
            <button type="button" onClick={() => setMes(comecoDoMes(new Date()))}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm hover:bg-gray-100">Mês atual</button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-xl border bg-white p-4">
            <p className="text-xs font-semibold uppercase text-gray-500">Ordens com cabos no mês</p>
            <p className="mt-1 text-2xl font-bold text-[#0a1f3e]">{linhasMes.length}</p>
          </div>
          <div className="rounded-xl border bg-white p-4 sm:col-span-1 lg:col-span-2">
            <p className="text-xs font-semibold uppercase text-gray-500">Total de cabos registrados no mês</p>
            <p className="mt-1 text-2xl font-bold text-[#0a1f3e]">{exibirQuantidade(geralMes)}</p>
            <p className="text-xs text-gray-500">Soma das seis bitolas (em metros, quando cadastradas nessa unidade)</p>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
          <table className="w-full min-w-[950px] border-collapse text-sm">
            <thead className="bg-[#0a1f3e] text-white">
              <tr>
                <th className="px-3 py-4 text-left">Nome completo (cliente)</th>
                <th className="px-3 py-4 text-left">O.S.</th>
                {COLUNAS.map(coluna => <th key={coluna} className="px-3 py-4 text-center">{coluna}</th>)}
              </tr>
            </thead>
            <tbody>
              {carregando ? (
                <tr><td colSpan={COLUNAS.length + 2} className="p-8 text-center text-gray-500">Carregando balanço...</td></tr>
              ) : linhasMes.length === 0 ? (
                <tr><td colSpan={COLUNAS.length + 2} className="p-8 text-center text-gray-500">Nenhuma O.S. com cabos encontrada neste mês.</td></tr>
              ) : linhasMes.map(linha => (
                <tr key={String(linha.id)} className="border-t border-gray-200 hover:bg-gray-50">
                  <td className="px-3 py-3 font-medium">{linha.cliente}</td>
                  <td className="px-3 py-3">{linha.numero}</td>
                  {COLUNAS.map(coluna => <td key={coluna} className="px-3 py-3 text-center tabular-nums">
                    {linha.quantidades[coluna] ? exibirQuantidade(linha.quantidades[coluna]) : '—'}
                  </td>)}
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-[#0a1f3e] bg-blue-50 font-bold text-[#0a1f3e]">
              <tr>
                <td className="px-3 py-4">TOTAL DO MÊS</td>
                <td className="px-3 py-4">{linhasMes.length} O.S.</td>
                {COLUNAS.map(coluna => <td key={coluna} className="px-3 py-4 text-center tabular-nums">
                  {exibirQuantidade(totaisMes[coluna])}
                </td>)}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <p className="text-xs text-gray-500">
        Os relatórios semanal e mensal consideram a data programada das O.S. com status Em Rua ou Finalizada e mostram apenas O.S. com cabos reconhecidos. Sábado e domingo são incluídos na semana anterior (segunda a sexta); o balanço mensal continua considerando a data real da O.S.
        Quantidades são exibidas conforme o cadastro dos itens (preferencialmente em metros).
        O status Finalizada não garante, por si só, que o estoque tenha sido abatido.
      </p>
    </div>
  );
}
