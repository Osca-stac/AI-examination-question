import React, { useEffect, useState, useRef } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import mammoth from 'mammoth';
import { jsPDF } from 'jspdf';
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx';
import { saveAs } from 'file-saver';
import { UploadCloud, Link as LinkIcon, FileText, Loader2, Download, Search, CheckCircle, FileQuestion, BookOpen, KeyRound } from 'lucide-react';
import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';

pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs`;

interface QuizQuestion {
  question: string;
  options: string[];
  answer: string;
  explanation: string;
}

const cleanOptionText = (opt: string) => opt.replace(/^(?:\([a-zA-Z]\)|[a-zA-Z][.)、])\s*/, '').trim();
const OPENAI_KEY_STORAGE_KEY = 'userOpenAIApiKey';
const GEMINI_KEY_STORAGE_KEY = 'userGeminiApiKey';

export default function App() {
  const [provider, setProvider] = useState<'openai' | 'gemini'>('openai');
  const [sourceType, setSourceType] = useState<'upload' | 'url'>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState<string>('');
  const [extractedText, setExtractedText] = useState<string>('');
  
  const [quizType, setQuizType] = useState('single');
  const [quizCount, setQuizCount] = useState(5);
  const [quizDifficulty, setQuizDifficulty] = useState('簡單');
  const [quizLanguage, setQuizLanguage] = useState('繁體中文');
  
  const [isLoading, setIsLoading] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState('');
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [error, setError] = useState('');
  const [openAiApiKeyInput, setOpenAiApiKeyInput] = useState('');
  const [geminiApiKeyInput, setGeminiApiKeyInput] = useState('');
  const [apiKeyNotice, setApiKeyNotice] = useState('');

  useEffect(() => {
    setOpenAiApiKeyInput(localStorage.getItem(OPENAI_KEY_STORAGE_KEY) || '');
    setGeminiApiKeyInput(localStorage.getItem(GEMINI_KEY_STORAGE_KEY) || '');
  }, []);

  const handleSaveApiKey = () => {
    const trimmedKey = (provider === 'openai' ? openAiApiKeyInput : geminiApiKeyInput).trim();
    if (!trimmedKey) {
      setError(`請先輸入 ${provider === 'openai' ? 'OpenAI' : 'Gemini'} API Key，再按儲存。`);
      setApiKeyNotice('');
      return;
    }
    if (provider === 'openai') {
      localStorage.setItem(OPENAI_KEY_STORAGE_KEY, trimmedKey);
      setOpenAiApiKeyInput(trimmedKey);
    } else {
      localStorage.setItem(GEMINI_KEY_STORAGE_KEY, trimmedKey);
      setGeminiApiKeyInput(trimmedKey);
    }
    setError('');
    setApiKeyNotice(`已儲存 ${provider === 'openai' ? 'OpenAI' : 'Gemini'} API Key（僅存在此瀏覽器）`);
  };

  const handleClearApiKey = () => {
    if (provider === 'openai') {
      localStorage.removeItem(OPENAI_KEY_STORAGE_KEY);
      setOpenAiApiKeyInput('');
    } else {
      localStorage.removeItem(GEMINI_KEY_STORAGE_KEY);
      setGeminiApiKeyInput('');
    }
    setError('');
    setApiKeyNotice(`已清除 ${provider === 'openai' ? 'OpenAI' : 'Gemini'} API Key`);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;
    setFile(selectedFile);
    setError('');
    
    try {
      setLoadingMsg('正在提取文件文字...');
      setIsLoading(true);
      if (selectedFile.name.endsWith('.pdf')) {
        const text = await extractTextFromPDF(selectedFile);
        setExtractedText(text);
      } else if (selectedFile.name.endsWith('.docx')) {
        const text = await extractTextFromWord(selectedFile);
        setExtractedText(text);
      } else {
        setError('僅支援 PDF 或 DOCX 檔案');
        setFile(null);
      }
    } catch (err: any) {
      console.error(err);
      setError('檔案讀取失敗：' + (err.message || '未知錯誤'));
      setFile(null);
    } finally {
      setIsLoading(false);
    }
  };

  const extractTextFromPDF = async (file: File): Promise<string> => {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    let fullText = '';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      const pageText = textContent.items.map((item: any) => item.str).join(' ');
      fullText += pageText + '\n\n';
    }
    return fullText;
  };

  const extractTextFromWord = async (file: File): Promise<string> => {
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer });
    return result.value;
  };

  const handleUrlFetch = async () => {
    if (!url) return;
    try {
      setLoadingMsg('正在抓取網頁內容...');
      setIsLoading(true);
      setError('');
      const res = await fetch('/api/fetch-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to fetch url');
      }
      const data = await res.json();
      setExtractedText(data.text);
      setFile(null); // Clear file if switching to URL
    } catch (err: any) {
      console.error(err);
      setError('網頁抓取失敗：' + err.message);
    } finally {
      setIsLoading(false);
    }
  };

  const generateQuiz = async () => {
    if (!extractedText) {
      setError('沒有可用的文字內容。請先上傳檔案或提取網址內容。');
      return;
    }
    try {
      setLoadingMsg('AI 正在為您生成題目，這可能需要幾秒鐘...');
      setIsLoading(true);
      setError('');
      
      const apiKey = (
        provider === 'openai'
          ? (localStorage.getItem(OPENAI_KEY_STORAGE_KEY) || openAiApiKeyInput)
          : (localStorage.getItem(GEMINI_KEY_STORAGE_KEY) || geminiApiKeyInput)
      ).trim();
      if (!apiKey) {
        setError(`請先在左側設定區輸入並儲存 ${provider === 'openai' ? 'OpenAI' : 'Gemini'} API Key。`);
        return;
      }
      
      let typeInstructions = '';
      switch (quizType) {
        case 'single':
          typeInstructions = '單選題 (Single Choice Questions), provide exactly 4 options.';
          break;
        case 'multiple':
          typeInstructions = '多選題 (Multiple Choice Questions), provide precisely 4 or 5 options and indicate multiple correct answers.';
          break;
        case 'tf':
          typeInstructions = '是非題 (True/False Questions), correct answer must be true or false (是/否).';
          break;
        case 'fill':
          typeInstructions = '填空題 (Fill in the blanks).';
          break;
        case 'short':
          typeInstructions = '簡答題 (Short Answer Questions).';
          break;
      }

      const prompt = `Please generate exactly ${quizCount} quiz questions based ONLY on the provided text.
      
Requirements:
1. Question Type: ${typeInstructions}
2. Difficulty: ${quizDifficulty} (簡單/中等/困難)
3. Language: ${quizLanguage} (Chinese -> 繁體中文, English -> English)
4. Do not invent facts not present in the text.
5. Provide the correct answer and a brief explanation for each question.
6. The output must be valid JSON object with this shape: {"questions":[{"question":"...","options":[],"answer":"...","explanation":"..."}]}.
7. CRITICAL: For options, do NOT include any prefix letters like "A.", "B)", or "(C)". Just provide the raw option text. For example, use "德國", NOT "A) 德國".

Make sure the JSON response does NOT contain duplicate questions.

Here is the source text to use:
${extractedText.substring(0, 50000)}
`;

      let resultText = '{"questions":[]}';

      if (provider === 'openai') {
        const openai = new OpenAI({
          apiKey,
          dangerouslyAllowBrowser: true,
        });
        const aiResponse = await openai.chat.completions.create({
          model: 'gpt-4o-mini',
          messages: [
            {
              role: 'system',
              content: 'You are a quiz generator. Return only valid JSON with no markdown and no extra text.',
            },
            {
              role: 'user',
              content: prompt,
            },
          ],
          response_format: { type: 'json_object' },
        });
        resultText = aiResponse.choices[0]?.message?.content || '{"questions":[]}';
      } else {
        const gemini = new GoogleGenAI({ apiKey });
        const aiResponse = await gemini.models.generateContent({
          model: 'gemini-2.0-flash',
          contents: `Return only valid JSON object with shape {"questions":[...]} and no markdown.\n\n${prompt}`,
        });
        resultText = aiResponse.text || '{"questions":[]}';
      }

      let data = [];
      try {
        const parsed = JSON.parse(resultText);
        data = Array.isArray(parsed) ? parsed : parsed.questions || [];
      } catch (e) {
        throw new Error(`${provider === 'openai' ? 'OpenAI' : 'Gemini'} 回傳的 JSON 格式無法解析`);
      }
      
      setQuestions(data);
    } catch (err: any) {
      console.error(err);
      setError('題目生成失敗：' + err.message);
    } finally {
      setIsLoading(false);
    }
  };

  const exportPDF = (withAnswers: boolean) => {
    const doc = new jsPDF();
    doc.addFont('https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.1.66/fonts/Roboto/Roboto-Regular.ttf', 'Roboto', 'normal');
    doc.setFont('Roboto');
    // Note: PDF generating with chinese characters often requires a specific font loaded.
    // For simplicity without embedding huge fonts, basic standard PDF export might have issues with CJK.
    // However, jsPDF supports CJK if provided proper fonts. As a fallback in browser, it might mess up.
    // A quick hack for robust CJK is generating HTML and using window.print() but let's stick to simple text for now
    let y = 10;
    doc.text(withAnswers ? "測驗卷 (含解答)" : "測驗卷", 10, y);
    y += 10;

    questions.forEach((q, idx) => {
      if (y > 270) { doc.addPage(); y = 10; }
      
      const lines = doc.splitTextToSize(`${idx + 1}. ${q.question}`, 180);
      doc.text(lines, 10, y);
      y += 7 * lines.length;

      if (q.options && q.options.length > 0) {
        const labels = ['A', 'B', 'C', 'D', 'E', 'F'];
        q.options.forEach((opt, oIdx) => {
          if (y > 270) { doc.addPage(); y = 10; }
          const optLines = doc.splitTextToSize(`   ${labels[oIdx]}. ${cleanOptionText(opt)}`, 180);
          doc.text(optLines, 10, y);
          y += 7 * optLines.length;
        });
      }

      if (withAnswers) {
        if (y > 270) { doc.addPage(); y = 10; }
        doc.setTextColor(0, 128, 0);
        doc.text(`答案: ${q.answer}`, 10, y);
        y += 7;
        doc.setTextColor(100, 100, 100);
        const expLines = doc.splitTextToSize(`解析: ${q.explanation}`, 180);
        doc.text(expLines, 10, y);
        y += 7 * expLines.length + 5;
        doc.setTextColor(0, 0, 0);
      } else {
        y += 10;
      }
    });

    doc.save(`quiz_${withAnswers ? 'with_answers' : 'no_answers'}.pdf`);
  };

  const exportWord = async (withAnswers: boolean) => {
    const children: any[] = [
      new Paragraph({
        text: withAnswers ? "測驗卷 (含解答)" : "測驗卷",
        heading: HeadingLevel.HEADING_1,
      }),
    ];

    questions.forEach((q, idx) => {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: `${idx + 1}. ${q.question}`, bold: true })],
          spacing: { before: 200, after: 100 },
        })
      );

      if (q.options && q.options.length > 0) {
        const labels = ['A', 'B', 'C', 'D', 'E', 'F'];
        q.options.forEach((opt, oIdx) => {
          children.push(
            new Paragraph({
              text: `${labels[oIdx]}. ${cleanOptionText(opt)}`,
              indent: { left: 720 }, // 0.5 inch
            })
          );
        });
      }

      if (withAnswers) {
        children.push(
          new Paragraph({
            children: [
              new TextRun({ text: "答案: ", bold: true, color: "008000" }),
              new TextRun({ text: q.answer, color: "008000" }),
            ],
            spacing: { before: 100 },
          }),
          new Paragraph({
            children: [
              new TextRun({ text: "解析: ", bold: true }),
              new TextRun({ text: q.explanation }),
            ],
            spacing: { after: 200 },
          })
        );
      } else {
        children.push(new Paragraph({ spacing: { before: 200, after: 200 } }));
      }
    });

    const doc = new Document({
      sections: [{ properties: {}, children }],
    });

    const blob = await Packer.toBlob(doc);
    saveAs(blob, `quiz_${withAnswers ? 'with_answers' : 'no_answers'}.docx`);
  };

  const exportTxt = (withAnswers: boolean) => {
    let content = (withAnswers ? "測驗卷 (含解答)\n\n" : "測驗卷\n\n");
    questions.forEach((q, idx) => {
      content += `${idx + 1}. ${q.question}\n`;
      if (q.options && q.options.length > 0) {
        const labels = ['A', 'B', 'C', 'D', 'E', 'F'];
        q.options.forEach((opt, oIdx) => {
          content += `   ${labels[oIdx]}. ${cleanOptionText(opt)}\n`;
        });
      }
      if (withAnswers) {
        content += `答案: ${q.answer}\n`;
        content += `解析: ${q.explanation}\n\n`;
      } else {
        content += "\n";
      }
    });

    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    saveAs(blob, `quiz_${withAnswers ? 'with_answers' : 'no_answers'}.txt`);
  };

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 font-sans">
      <header className="bg-white shadow">
        <div className="max-w-5xl mx-auto py-6 px-4 flex items-center gap-3">
          <BookOpen className="text-blue-600 w-8 h-8" />
          <h1 className="text-2xl font-bold text-gray-900">智能出題機 Quiz Generator</h1>
        </div>
      </header>

      <main className="max-w-5xl mx-auto py-8 px-4 grid grid-cols-1 md:grid-cols-12 gap-8">
        
        {/* Left Column: Config */}
        <div className="md:col-span-4 space-y-6">
          
          <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <span className="bg-blue-100 text-blue-800 w-6 h-6 rounded-full inline-flex items-center justify-center text-sm">1</span> 
              資料來源
            </h2>
            
            <div className="inline-flex rounded-md shadow-sm mb-4 w-full">
              <button
                onClick={() => setSourceType('upload')}
                className={`flex-1 px-4 py-2 text-sm font-medium border ${sourceType === 'upload' ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'} rounded-l-lg`}
              >
                檔案上傳
              </button>
              <button
                onClick={() => setSourceType('url')}
                className={`flex-1 px-4 py-2 text-sm font-medium border border-l-0 ${sourceType === 'url' ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'} rounded-r-lg`}
              >
                網址輸入
              </button>
            </div>

            {sourceType === 'upload' ? (
              <div className="mt-2">
                <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-dashed border-gray-300 rounded-lg cursor-pointer bg-gray-50 hover:bg-gray-100 transition-colors">
                  <div className="flex flex-col items-center justify-center pt-5 pb-6">
                    <UploadCloud className="w-8 h-8 text-gray-400 mb-2" />
                    <p className="mb-2 text-sm text-gray-500"><span className="font-semibold">點擊上傳</span> 或拖曳檔案</p>
                    <p className="text-xs text-gray-500">支援 .pdf, .docx</p>
                  </div>
                  <input type="file" className="hidden" accept=".pdf,.docx" onChange={handleFileUpload} />
                </label>
                {file && <p className="mt-2 text-sm text-green-600 flex items-center gap-1"><CheckCircle className="w-4 h-4"/> 已選擇: {file.name}</p>}
              </div>
            ) : (
              <div className="mt-2 flex gap-2">
                <input 
                  type="url" 
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://example.com"
                  className="flex-1 rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button 
                  onClick={handleUrlFetch}
                  className="bg-gray-800 text-white px-3 py-2 rounded-md text-sm hover:bg-gray-700 transition"
                >
                  抓取
                </button>
              </div>
            )}
            {extractedText && (
              <div className="mt-3 text-xs text-gray-500 bg-green-50 p-2 rounded border border-green-100 flex justify-between items-center">
                <span>✓ 已成功提取 {extractedText.length} 字元</span>
                <span className="text-blue-600 cursor-pointer hover:underline" onClick={() => alert(extractedText.substring(0, 500) + '...')}>預覽片段</span>
              </div>
            )}
          </div>

          <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <span className="bg-blue-100 text-blue-800 w-6 h-6 rounded-full inline-flex items-center justify-center text-sm">2</span> 
              AI 供應商與 API Key 設定
            </h2>
            <p className="text-sm text-gray-600 mb-3">
              你的 Key 只會儲存在目前瀏覽器的 localStorage，不會傳送到任何伺服器。
            </p>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setProvider('openai');
                    setApiKeyNotice('');
                    setError('');
                  }}
                  className={`rounded-md border px-3 py-2 text-sm font-medium transition ${provider === 'openai' ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'}`}
                >
                  使用 OpenAI
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProvider('gemini');
                    setApiKeyNotice('');
                    setError('');
                  }}
                  className={`rounded-md border px-3 py-2 text-sm font-medium transition ${provider === 'gemini' ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'}`}
                >
                  使用 Gemini
                </button>
              </div>
              <input
                type="password"
                value={provider === 'openai' ? openAiApiKeyInput : geminiApiKeyInput}
                onChange={(e) => {
                  if (provider === 'openai') {
                    setOpenAiApiKeyInput(e.target.value);
                  } else {
                    setGeminiApiKeyInput(e.target.value);
                  }
                  setApiKeyNotice('');
                }}
                placeholder={provider === 'openai' ? '請輸入您的 OpenAI API Key' : '請輸入您的 Gemini API Key'}
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="flex gap-2">
                <button
                  onClick={handleSaveApiKey}
                  type="button"
                  className="flex-1 inline-flex items-center justify-center gap-2 bg-blue-600 text-white px-3 py-2 rounded-md text-sm hover:bg-blue-700 transition"
                >
                  <KeyRound className="w-4 h-4" />
                  儲存
                </button>
                <button
                  onClick={handleClearApiKey}
                  type="button"
                  className="flex-1 bg-gray-100 text-gray-700 px-3 py-2 rounded-md text-sm hover:bg-gray-200 transition"
                >
                  清除
                </button>
              </div>
              {apiKeyNotice && (
                <div className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-md px-3 py-2">
                  {apiKeyNotice}
                </div>
              )}
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <span className="bg-blue-100 text-blue-800 w-6 h-6 rounded-full inline-flex items-center justify-center text-sm">3</span> 
              出題設定
            </h2>
            
            <div className="space-y-4">
               <div>
                 <label className="block text-sm font-medium text-gray-700 mb-1">題型</label>
                 <select value={quizType} onChange={(e) => setQuizType(e.target.value)} className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 outline-none">
                   <option value="single">單選題</option>
                   <option value="multiple">多選題</option>
                   <option value="tf">是非題</option>
                   <option value="fill">填空題</option>
                   <option value="short">簡答題</option>
                 </select>
               </div>
               
               <div>
                 <label className="block text-sm font-medium text-gray-700 mb-1">題目數量: {quizCount} 題</label>
                 <input 
                   type="range" min="1" max="50" value={quizCount} 
                   onChange={(e) => setQuizCount(parseInt(e.target.value))} 
                   className="w-full accent-blue-600"
                 />
                 <div className="flex justify-between text-xs text-gray-400 mt-1">
                   <span>1</span><span>25</span><span>50</span>
                 </div>
               </div>

               <div className="grid grid-cols-2 gap-4">
                 <div>
                   <label className="block text-sm font-medium text-gray-700 mb-1">難易度</label>
                   <select value={quizDifficulty} onChange={(e) => setQuizDifficulty(e.target.value)} className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 outline-none">
                     <option value="簡單">簡單</option>
                     <option value="中等">中等</option>
                     <option value="困難">困難</option>
                   </select>
                 </div>
                 <div>
                   <label className="block text-sm font-medium text-gray-700 mb-1">輸出語言</label>
                   <select value={quizLanguage} onChange={(e) => setQuizLanguage(e.target.value)} className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 outline-none">
                     <option value="繁體中文">繁體中文</option>
                     <option value="English">英文</option>
                   </select>
                 </div>
               </div>
            </div>

            <button 
              onClick={generateQuiz}
              disabled={isLoading || !extractedText}
              className="mt-6 w-full flex items-center justify-center gap-2 bg-blue-600 text-white py-3 rounded-lg font-medium hover:bg-blue-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <FileQuestion className="w-5 h-5" />}
              {isLoading ? '處理中...' : '開始出題'}
            </button>

            {error && (
              <div className="mt-4 p-3 bg-red-50 text-red-700 text-sm rounded-md border border-red-200">
                {error}
              </div>
            )}
            
            {isLoading && (
              <div className="mt-4 text-sm text-center text-gray-500 flex flex-col items-center">
                <p>{loadingMsg}</p>
                <div className="w-full bg-gray-200 rounded-full h-1.5 mt-2">
                   <div className="bg-blue-600 h-1.5 rounded-full w-2/3 animate-pulse"></div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Results */}
        <div className="md:col-span-8 flex flex-col pt-0 pb-10">
          <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 flex-1 min-h-[500px] flex flex-col">
            <div className="flex justify-between items-center mb-6 pb-4 border-b border-gray-100">
              <h2 className="text-xl font-semibold flex items-center gap-2">
                <span className="bg-blue-100 text-blue-800 w-6 h-6 rounded-full inline-flex items-center justify-center text-sm">4</span> 
                測驗結果
              </h2>
              {questions.length > 0 && (
                <div className="flex gap-2">
                  <div className="relative group">
                    <button className="flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-blue-700 bg-blue-50 rounded-md hover:bg-blue-100 transition">
                      <Download className="w-4 h-4" /> 匯出學生版 (不含答案)
                    </button>
                    <div className="absolute top-full right-0 mt-1 hidden group-hover:flex flex-col bg-white shadow-lg border border-gray-100 rounded-md w-32 z-10 overflow-hidden">
                      <button onClick={() => exportTxt(false)} className="px-4 py-2 text-left text-sm hover:bg-gray-50">純文字 TXT</button>
                      <button onClick={() => exportWord(false)} className="px-4 py-2 text-left text-sm hover:bg-gray-50 border-t border-gray-100">Word DOCX</button>
                      <button onClick={() => exportPDF(false)} className="px-4 py-2 text-left text-sm hover:bg-gray-50 border-t border-gray-100">PDF</button>
                    </div>
                  </div>
                  
                  <div className="relative group">
                    <button className="flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-green-700 bg-green-50 rounded-md hover:bg-green-100 transition">
                      <Download className="w-4 h-4" /> 匯出教師版 (含答案)
                    </button>
                    <div className="absolute top-full right-0 mt-1 hidden group-hover:flex flex-col bg-white shadow-lg border border-gray-100 rounded-md w-32 z-10 overflow-hidden">
                      <button onClick={() => exportTxt(true)} className="px-4 py-2 text-left text-sm hover:bg-gray-50">純文字 TXT</button>
                      <button onClick={() => exportWord(true)} className="px-4 py-2 text-left text-sm hover:bg-gray-50 border-t border-gray-100">Word DOCX</button>
                      <button onClick={() => exportPDF(true)} className="px-4 py-2 text-left text-sm hover:bg-gray-50 border-t border-gray-100">PDF</button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {questions.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-gray-400">
                <Search className="w-16 h-16 text-gray-200 mb-4" />
                <p>設定好內容後點擊「開始出題」</p>
                <p className="text-sm">系統將為您自動生成題目與解析</p>
              </div>
            ) : (
              <div className="space-y-6 overflow-y-auto pr-2 custom-scrollbar">
                {questions.map((q, idx) => (
                  <div key={idx} className="p-4 rounded-lg border border-gray-200 hover:border-blue-200 transition-colors bg-gray-50/50">
                    <div className="font-medium text-gray-900 mb-3 flex gap-2">
                       <span className="text-blue-600 font-bold">{idx + 1}.</span> 
                       {q.question}
                    </div>
                    
                    {q.options && q.options.length > 0 && (
                      <div className="pl-6 space-y-2 mb-4">
                        {q.options.map((opt, oIdx) => (
                          <div key={oIdx} className="flex items-start gap-2 text-sm text-gray-700">
                            <span className="font-semibold text-gray-500 w-5">
                              {['A', 'B', 'C', 'D', 'E', 'F'][oIdx]}.
                            </span>
                            {cleanOptionText(opt)}
                          </div>
                        ))}
                      </div>
                    )}
                    
                    <div className="pl-6 pt-3 border-t border-gray-200 mt-3 space-y-2">
                      <div className="text-sm">
                        <span className="font-semibold text-green-700">答案：</span>
                        <span className="text-gray-900 font-medium">{q.answer}</span>
                      </div>
                      <div className="text-sm">
                        <span className="font-semibold text-blue-700">解析：</span>
                        <span className="text-gray-700">{q.explanation}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
            
          </div>
        </div>
      </main>
      
      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: #f1f1f1; 
          border-radius: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: #c1c1c1; 
          border-radius: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: #a8a8a8; 
        }
      `}</style>
    </div>
  );
}
