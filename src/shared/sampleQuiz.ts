import type { QuizQuestionData } from './types.ts';

export const SAMPLE_PREVIEW_QUESTIONS: QuizQuestionData[] = [
  {
    question_number: 1,
    question: 'भारत और कनाडा ने CEPA वार्ता के बाद वर्ष 2030 तक द्विपक्षीय व्यापार का लक्ष्य कितना रखा है?',
    options: {
      A: '25 बिलियन डॉलर',
      B: '50 बिलियन डॉलर',
      C: '75 बिलियन डॉलर',
      D: '100 बिलियन डॉलर',
    },
    correct_answer: 'B',
    explanation: 'दोनों देशों ने 2030 तक द्विपक्षीय व्यापार को 50 बिलियन डॉलर तक बढ़ाने का लक्ष्य निर्धारित किया है।',
    category: 'International Affairs',
    source_url: 'https://pib.gov.in',
    published_date: '2026-12-16',
    verification_status: 'verified',
  },
  {
    question_number: 2,
    question: 'भारतीय रिज़र्व बैंक (RBI) की मौद्रिक नीति समिति ने डिजिटल भुगतान सुरक्षा के लिए किस नए फ्रेमवर्क की घोषणा की है?',
    options: {
      A: 'UPI-Shield 2.0',
      B: 'e-Rupee Vault',
      C: 'Digital Payment Intelligence Platform',
      D: 'FinGuard India',
    },
    correct_answer: 'C',
    explanation: 'RBI ने वास्तविक समय में डिजिटल धोखाधड़ी रोकने के लिए Digital Payment Intelligence Platform की पहल की है।',
    category: 'Economy & Banking',
    source_url: 'https://rbi.org.in',
    published_date: '2026-12-16',
    verification_status: 'verified',
  },
  {
    question_number: 3,
    question: 'ISRO ने अपने आगामी मानव अंतरिक्ष मिशन गगनयान के क्रू मॉड्यूल रिकवरी परीक्षण के लिए किसके साथ अभ्यास पूरा किया?',
    options: {
      A: 'भारतीय वायु सेना',
      B: 'भारतीय नौसेना',
      C: 'भारतीय तटरक्षक बल',
      D: 'DRDO नौसैनिक इकाई',
    },
    correct_answer: 'B',
    explanation: 'ISRO और भारतीय नौसेना ने गगनयान क्रू मॉड्यूल की समुद्री रिकवरी के लिए संयुक्त परीक्षण पूरा किया।',
    category: 'Science & Technology',
    source_url: 'https://isro.gov.in',
    published_date: '2026-12-15',
    verification_status: 'verified',
  },
];
