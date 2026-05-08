/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  collection, 
  onSnapshot, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  doc, 
  query, 
  orderBy, 
  Timestamp,
  getDocFromServer
} from 'firebase/firestore';
import { 
  signInWithPopup, 
  GoogleAuthProvider, 
  onAuthStateChanged, 
  signOut
} from 'firebase/auth';
import { 
  format, 
  startOfMonth, 
  endOfMonth, 
  startOfWeek, 
  endOfWeek, 
  eachDayOfInterval, 
  isSameMonth, 
  isSameDay, 
  addMonths, 
  subMonths,
  parse,
  isWithinInterval,
  addMinutes,
  differenceInDays,
  startOfDay
} from 'date-fns';
import { ko } from 'date-fns/locale';
import { 
  motion, 
  AnimatePresence,
  Reorder
} from 'motion/react';
import { 
  Calendar as CalendarIcon, 
  LayoutList, 
  Plus, 
  LogOut, 
  LogIn, 
  ChevronLeft, 
  ChevronRight, 
  Clock, 
  MapPin, 
  User as UserIcon,
  Trash2,
  Edit2,
  X,
  AlertCircle,
  ExternalLink,
  Coins,
  Ticket
} from 'lucide-react';
import { db, auth, storage } from './firebase';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import ReactQuill from 'react-quill-new';
import 'react-quill-new/dist/quill.snow.css';
import DOMPurify from 'dompurify';
import { cn } from './lib/utils';

// --- Types ---

interface Lecture {
  id: string;
  title: string;
  instructor: string;
  description?: string;
  isHtmlMode?: boolean;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  location?: string;
  feeType: 'free' | 'paid';
  feeAmount?: number;
  authorUid: string;
  createdAt: Timestamp;
}

enum ViewMode {
  LIST = 'list',
  CALENDAR = 'calendar'
}

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: any;
}

// --- Helpers ---

const handleFirestoreError = (error: unknown, operationType: OperationType, path: string | null) => {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
};

const getDDay = (dateStr: string) => {
  const targetDate = parse(dateStr, 'yyyy-MM-dd', new Date());
  const today = startOfDay(new Date());
  const diff = differenceInDays(targetDate, today);
  
  if (diff === 0) return 'D-Day';
  if (diff > 0) return `D-${diff}`;
  return `D+${Math.abs(diff)}`;
};

const checkOverlap = (newLecture: Partial<Lecture>, existingLectures: Lecture[], excludeId?: string) => {
  if (!newLecture.date || !newLecture.startTime || !newLecture.endTime) return null;

  const newStart = parse(`${newLecture.date} ${newLecture.startTime}`, 'yyyy-MM-dd HH:mm', new Date());
  const newEnd = parse(`${newLecture.date} ${newLecture.endTime}`, 'yyyy-MM-dd HH:mm', new Date());

  for (const lecture of existingLectures) {
    if (lecture.id === excludeId) continue;
    if (lecture.date !== newLecture.date) continue;

    const existingStart = parse(`${lecture.date} ${lecture.startTime}`, 'yyyy-MM-dd HH:mm', new Date());
    const existingEnd = parse(`${lecture.date} ${lecture.endTime}`, 'yyyy-MM-dd HH:mm', new Date());

    if (newStart < existingEnd && existingStart < newEnd) {
      return lecture;
    }
  }
  return null;
};

// --- Components ---

const quickLinks = [
  { title: "국어", url: "https://to.smmt.kr/book" },
  { title: "고등\n수학", url: "https://to.smmt.kr/math1" },
  { title: "초중\n수학", url: "https://to.smmt.kr/math2" },
  { title: "영어", url: "https://to.smmt.kr/eng" },
  { title: "사회", url: "https://to.smmt.kr/soc" },
  { title: "과학", url: "https://to.smmt.kr/sci" },
  { title: "경영", url: "https://to.smmt.kr/wonjang" },
  { title: "대입", url: "https://to.smmt.kr/univ" },
  { title: "고입", url: "https://to.smmt.kr/high" },
  { title: "논술", url: "https://to.smmt.kr/nonsul" },
  { title: "에듀\n테크", url: "https://to.smmt.kr/edtech" },
  { title: "블로그", url: "https://to.smmt.kr/subject" },
];

const HOLIDAYS_2026: Record<string, string> = {
  '2026-01-01': '신정',
  '2026-02-16': '설날연휴',
  '2026-02-17': '설날',
  '2026-02-18': '설날연휴',
  '2026-03-01': '삼일절',
  '2026-03-02': '대체공휴일',
  '2026-05-05': '어린이날',
  '2026-05-24': '부처님오신날',
  '2026-05-25': '대체공휴일',
  '2026-06-06': '현충일',
  '2026-08-15': '광복절',
  '2026-08-17': '대체공휴일',
  '2026-09-24': '추석연휴',
  '2026-09-25': '추석',
  '2026-09-26': '추석연휴',
  '2026-09-28': '대체공휴일',
  '2026-10-03': '개천절',
  '2026-10-05': '대체공휴일',
  '2026-10-09': '한글날',
  '2026-12-25': '성탄절',
};

export default function App() {
  const [isAdmin, setIsAdmin] = useState(false);
  const [showAdminPrompt, setShowAdminPrompt] = useState(false);
  const [password, setPassword] = useState('');
  const [lectures, setLectures] = useState<Lecture[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>(ViewMode.LIST);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingLecture, setEditingLecture] = useState<Lecture | null>(null);
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [selectedLectureId, setSelectedLectureId] = useState<string | null>(null);

  const listRef = useRef<HTMLDivElement>(null);

  const [jumpingIndices, setJumpingIndices] = useState<number[]>([]);

  // Randomly select 3 indices to jump every 4 seconds
  useEffect(() => {
    const interval = setInterval(() => {
      const indices: number[] = [];
      const count = Math.min(3, quickLinks.length);
      while (indices.length < count) {
        const r = Math.floor(Math.random() * quickLinks.length);
        if (!indices.includes(r)) indices.push(r);
      }
      setJumpingIndices(indices);
      // Clear after the animation duration
      setTimeout(() => setJumpingIndices([]), 1000);
    }, 4000);
    return () => clearInterval(interval);
  }, []);

  // Real-time lectures listener
  useEffect(() => {
    const q = query(collection(db, 'lectures'), orderBy('date', 'asc'), orderBy('startTime', 'asc'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const data = snapshot.docs.map(doc => {
        const d = doc.data();
        return { 
          id: doc.id, 
          ...d,
          feeType: d.feeType || 'free',
          feeAmount: d.feeAmount || 0
        } as Lecture;
      });
      setLectures(data);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'lectures');
    });

    return unsubscribe;
  }, []);

  // Scroll to selected lecture when switching to list view
  useEffect(() => {
    if (viewMode === ViewMode.LIST && selectedLectureId) {
      const element = document.getElementById(`lecture-${selectedLectureId}`);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        // Clear selection after a delay
        const timer = setTimeout(() => setSelectedLectureId(null), 3000);
        return () => clearTimeout(timer);
      }
    }
  }, [viewMode, selectedLectureId]);

  const handleAdminLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (password === '4406') {
      setIsAdmin(true);
      setShowAdminPrompt(false);
      setPassword('');
    } else {
      alert('비밀번호가 틀렸습니다.');
    }
  };

  const handleAdminLogout = () => {
    setIsAdmin(false);
  };

  const handleSaveLecture = async (lectureData: Partial<Lecture>) => {
    if (!isAdmin) return;

    const overlap = checkOverlap(lectureData, lectures, editingLecture?.id);
    if (overlap) {
      alert(`일정이 겹칩니다: ${overlap.title} (${overlap.startTime} - ${overlap.endTime})`);
      return;
    }

    try {
      if (editingLecture) {
        await updateDoc(doc(db, 'lectures', editingLecture.id), {
          ...lectureData,
          updatedAt: Timestamp.now()
        });
      } else {
        await addDoc(collection(db, 'lectures'), {
          ...lectureData,
          authorUid: 'admin',
          createdAt: Timestamp.now()
        });
      }
      setIsModalOpen(false);
      setEditingLecture(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'lectures');
    }
  };

  const handleDeleteLecture = async (id: string) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'lectures', id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'lectures');
    }
  };

  return (
    <div className="min-h-screen bg-[#F9F9F9] text-slate-900 font-body pb-24">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/80 backdrop-blur-md border-b border-slate-100 px-4 sm:px-6 py-3 sm:py-4 flex items-center justify-between">
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="w-8 h-8 sm:w-10 sm:h-10 bg-black rounded-xl flex items-center justify-center text-white shadow-lg shadow-slate-200">
            <CalendarIcon className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <h1 className="text-lg sm:text-xl font-black tracking-tight font-headline">SMMT 스케줄러</h1>
        </div>
        <div className="flex items-center gap-2 sm:gap-4">
          {isAdmin ? (
            <div className="flex items-center gap-2">
              <span className="text-[10px] sm:text-xs font-black bg-black text-white px-2 py-1 rounded-lg uppercase tracking-widest font-label">ADMIN</span>
              <button 
                onClick={handleAdminLogout}
                className="p-2 text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
                title="관리자 로그아웃"
              >
                <LogOut className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>
          ) : (
            <button 
              onClick={() => setShowAdminPrompt(true)}
              className="text-[10px] text-slate-300 hover:text-slate-500 transition-colors uppercase tracking-widest font-label"
            >
              Admin
            </button>
          )}
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 sm:pt-8">
        {/* View Controls */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-6 mb-8 sm:mb-10">
          <div>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tighter font-headline">
              {viewMode === ViewMode.LIST ? '강의 목록' : format(currentMonth, 'yyyy년 M월', { locale: ko })}
            </h2>
            <p className="text-slate-400 text-[10px] sm:text-sm mt-1 font-label uppercase tracking-widest">
              {lectures.length}개의 예정된 세션
            </p>
          </div>
          
          <div className="flex items-center gap-1 bg-white p-1 rounded-2xl shadow-sm border border-slate-100 w-fit">
            <button 
              onClick={() => setViewMode(ViewMode.LIST)}
              className={cn(
                "flex items-center gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer",
                viewMode === ViewMode.LIST ? "bg-black text-white shadow-md shadow-slate-200" : "text-slate-400 hover:text-slate-600"
              )}
            >
              <LayoutList className="w-3.5 h-3.5 sm:w-4 h-4" />
              리스트
            </button>
            <button 
              onClick={() => setViewMode(ViewMode.CALENDAR)}
              className={cn(
                "flex items-center gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer",
                viewMode === ViewMode.CALENDAR ? "bg-black text-white shadow-md shadow-slate-200" : "text-slate-400 hover:text-slate-600"
              )}
            >
              <CalendarIcon className="w-3.5 h-3.5 sm:w-4 h-4" />
              달력
            </button>
          </div>
        </div>

        {viewMode === ViewMode.LIST ? (
          <div className="space-y-4 sm:space-y-6">
            {lectures.length === 0 ? (
              <div className="bg-white rounded-3xl p-8 sm:p-12 text-center border border-dashed border-slate-200">
                <p className="text-slate-400 text-sm">등록된 강의가 없습니다.</p>
              </div>
            ) : (
              lectures.map((lecture) => (
                <LectureCard 
                  key={lecture.id} 
                  lecture={lecture} 
                  isAdmin={isAdmin}
                  isSelected={selectedLectureId === lecture.id}
                  onEdit={() => {
                    setEditingLecture(lecture);
                    setIsModalOpen(true);
                  }}
                  onDelete={() => handleDeleteLecture(lecture.id)}
                />
              ))
            )}
          </div>
        ) : (
          <CalendarView 
            currentMonth={currentMonth} 
            setCurrentMonth={setCurrentMonth}
            lectures={lectures}
            onLectureClick={(id) => {
              setSelectedLectureId(id);
              setViewMode(ViewMode.LIST);
            }}
          />
        )}

        {/* Quick Links Grid */}
        <div className="mt-16 sm:mt-24 mb-12">
          <div className="flex items-center gap-4 mb-10">
            <div className="h-2 flex-1 bg-black/5 rounded-full"></div>
            <h3 className="text-xl sm:text-3xl font-black text-black uppercase tracking-tighter font-headline px-2">써밋 과목방 안내</h3>
            <div className="h-2 flex-1 bg-black/5 rounded-full"></div>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3 sm:gap-4">
            {quickLinks.map((link, idx) => {
              const grayscaleColors = [
                "bg-black text-white",
                "bg-zinc-800 text-white",
                "bg-zinc-600 text-white",
                "bg-zinc-400 text-black",
                "bg-zinc-200 text-black",
                "bg-zinc-100 text-black",
                "bg-white text-black"
              ];
              const colorClass = grayscaleColors[idx % grayscaleColors.length];
              const isJumping = jumpingIndices.includes(idx);
              
              return (
                <motion.a 
                  key={link.title}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  animate={isJumping ? { 
                    y: [0, -40, 0],
                    transition: { duration: 0.6, ease: "easeInOut" }
                  } : { 
                    y: 0 
                  }}
                  className={cn(
                    "aspect-square rounded-[2rem] flex flex-col items-center justify-center text-center p-2 transition-all hover:-translate-y-1 active:translate-y-0.5 shadow-[0_10px_20px_-10px_rgba(0,0,0,0.3)] border-b-4 border-black/10 cursor-pointer",
                    colorClass
                  )}
                >
                  <span className="text-xl sm:text-2xl font-black leading-[1.1] whitespace-pre-line tracking-tighter break-keep">
                    {link.title}
                  </span>
                </motion.a>
              );
            })}
          </div>
        </div>
      </main>

      {/* FAB - Only for Admin */}
      {isAdmin && (
        <button 
          onClick={() => {
            setEditingLecture(null);
            setIsModalOpen(true);
          }}
          className="fixed bottom-6 right-6 sm:bottom-8 sm:right-8 w-14 h-14 sm:w-16 sm:h-16 bg-black text-white rounded-2xl shadow-2xl shadow-slate-200 flex items-center justify-center hover:scale-110 active:scale-95 transition-transform z-40 group cursor-pointer"
        >
          <Plus className="w-7 h-7 sm:w-8 sm:h-8 group-hover:rotate-90 transition-transform duration-300" />
        </button>
      )}

      {/* Admin Password Prompt */}
      {showAdminPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm">
          <div className="w-full max-w-xs bg-white rounded-3xl shadow-2xl p-6">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-lg font-black tracking-tight">관리자 인증</h3>
              <button onClick={() => setShowAdminPrompt(false)} className="p-1 hover:bg-slate-50 rounded-full cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <form onSubmit={handleAdminLogin} className="space-y-4">
              <input 
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="비밀번호 입력"
                className="w-full px-4 py-3 bg-slate-50 border-none rounded-xl focus:ring-2 focus:ring-black font-bold"
                autoFocus
              />
              <button 
                type="submit"
                className="w-full py-3 bg-black text-white rounded-xl font-bold hover:bg-slate-800 transition-all cursor-pointer"
              >
                확인
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal */}
      {isModalOpen && (
        <LectureModal 
          lecture={editingLecture}
          onClose={() => {
            setIsModalOpen(false);
            setEditingLecture(null);
          }}
          onSave={handleSaveLecture}
        />
      )}
    </div>
  );
}

// --- Sub-components ---

function LectureCard({ lecture, isAdmin, isSelected, onEdit, onDelete }: { 
  key?: string,
  lecture: Lecture, 
  isAdmin: boolean, 
  isSelected?: boolean,
  onEdit: () => void, 
  onDelete: () => void | Promise<void> 
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  useEffect(() => {
    if (isSelected) {
      setIsExpanded(true);
    }
  }, [isSelected]);

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (showDeleteConfirm) {
      onDelete();
      setShowDeleteConfirm(false);
    } else {
      setShowDeleteConfirm(true);
      // Reset after 3 seconds if not clicked again
      setTimeout(() => setShowDeleteConfirm(false), 3000);
    }
  };
  return (
    <div 
      id={`lecture-${lecture.id}`}
      className={cn(
        "bg-white rounded-3xl shadow-sm border border-slate-100 overflow-hidden transition-all",
        isExpanded ? "ring-2 ring-black/10" : "",
        isSelected ? "ring-2 ring-black shadow-xl scale-[1.02]" : ""
      )}
    >
      <div 
        className="p-4 sm:p-6 cursor-pointer flex items-start justify-between"
        onClick={() => setIsExpanded(!isExpanded)}
      >
        <div className="flex flex-col gap-1 w-full">
          <div className="flex items-center justify-between w-full mb-1">
            <span className="text-[11px] sm:text-[13px] font-bold text-slate-900 uppercase tracking-widest font-label">
              {format(parse(lecture.date, 'yyyy-MM-dd', new Date()), 'M월 d일 (E)', { locale: ko })} • {lecture.startTime} - {lecture.endTime}
            </span>
            <span className={cn(
              "text-[10px] sm:text-xs font-black px-2 py-0.5 sm:py-1 rounded-lg",
              getDDay(lecture.date) === 'D-Day' ? "bg-black text-white" : "bg-slate-100 text-slate-900"
            )}>
              {getDDay(lecture.date)}
            </span>
          </div>
          
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 sm:w-8 sm:h-8 bg-black rounded-full flex items-center justify-center">
                <UserIcon className="w-3 h-3 sm:w-4 sm:h-4 text-white" />
              </div>
              <span className="text-xl sm:text-2xl font-black text-black tracking-tight">{lecture.instructor}</span>
            </div>
            <h3 className="text-base sm:text-lg font-bold text-slate-600 font-headline ml-8 sm:ml-10">{lecture.title}</h3>
          </div>
        </div>
        <div className="flex flex-col items-end gap-2 ml-2 sm:ml-4">
          <div className={cn("transition-transform duration-300", isExpanded ? "rotate-180" : "")}>
            <ChevronLeft className="w-4 h-4 sm:w-5 sm:h-5 text-slate-300 -rotate-90" />
          </div>
        </div>
      </div>

      {isExpanded && (
        <div className="px-4 sm:px-6 pb-4 sm:pb-6 pt-2 border-t border-slate-50 animate-in fade-in slide-in-from-top-2 duration-300">
          <div className="space-y-4 sm:space-y-6">
            <div className="flex flex-wrap items-center gap-3 sm:gap-4">
              {lecture.location && (
                <div className="flex items-center gap-1.5 sm:gap-2 text-slate-500 bg-slate-50 px-3 py-1.5 rounded-xl">
                  <MapPin className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  <span className="text-[10px] sm:text-xs font-bold">{lecture.location}</span>
                </div>
              )}
              <div className={cn(
                "flex items-center gap-1.5 sm:gap-2 px-3 py-1.5 rounded-xl",
                lecture.feeType === 'free' ? "text-green-600 bg-green-50" : "text-blue-600 bg-blue-50"
              )}>
                {lecture.feeType === 'free' ? <Ticket className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <Coins className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
                <span className="text-[10px] sm:text-xs font-bold">
                  {lecture.feeType === 'free' ? '무료' : `${lecture.feeAmount?.toLocaleString()}원`}
                </span>
              </div>
            </div>

            {lecture.description && (
              <div className="space-y-1 sm:space-y-2">
                <span className="text-[9px] sm:text-[10px] font-bold text-slate-400 uppercase tracking-widest font-label">강의 설명</span>
                {lecture.isHtmlMode ? (
                  <div 
                    className="text-xs sm:text-sm text-slate-600 leading-relaxed prose prose-sm max-w-none"
                    dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(lecture.description) }}
                  />
                ) : (
                  <div className="ql-snow">
                    <div 
                      className="ql-editor p-0 text-xs sm:text-sm text-slate-600 leading-relaxed prose prose-sm max-w-none"
                      dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(lecture.description) }}
                    />
                  </div>
                )}
              </div>
            )}
            
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <span className="text-[9px] sm:text-[10px] font-bold text-slate-400 uppercase tracking-widest font-label">장소</span>
                <div className="flex items-center gap-2 text-slate-700">
                  <MapPin className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-900" />
                  <span className="text-xs sm:text-sm font-semibold">{lecture.location || '미지정'}</span>
                </div>
              </div>
              <div className="space-y-1">
                <span className="text-[9px] sm:text-[10px] font-bold text-slate-400 uppercase tracking-widest font-label">시간</span>
                <div className="flex items-center gap-2 text-slate-700">
                  <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-900" />
                  <span className="text-xs sm:text-sm font-semibold">{lecture.startTime} - {lecture.endTime}</span>
                </div>
              </div>
            </div>

            {isAdmin && (
              <div className="flex items-center justify-end gap-2 sm:gap-3 pt-4 border-t border-slate-50">
                <button 
                  onClick={handleDeleteClick}
                  className={cn(
                    "flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-bold rounded-xl transition-all",
                    showDeleteConfirm 
                      ? "bg-red-500 text-white shadow-lg shadow-red-100 animate-pulse" 
                      : "text-red-500 hover:bg-red-50"
                  )}
                >
                  <Trash2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  {showDeleteConfirm ? '정말 삭제할까요?' : '삭제'}
                </button>
                {!showDeleteConfirm && (
                  <button 
                    onClick={(e) => { e.stopPropagation(); onEdit(); }}
                    className="flex items-center gap-1.5 sm:gap-2 px-4 sm:px-5 py-1.5 sm:py-2 bg-black text-white text-xs sm:text-sm font-bold rounded-xl shadow-lg shadow-slate-200 hover:bg-slate-800 transition-all"
                  >
                    <Edit2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    수정
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function CalendarView({ currentMonth, setCurrentMonth, lectures, onLectureClick }: { 
  currentMonth: Date, 
  setCurrentMonth: (d: Date) => void,
  lectures: Lecture[],
  onLectureClick: (id: string) => void
}) {
  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(currentMonth), { weekStartsOn: 0 });
    const end = endOfWeek(endOfMonth(currentMonth), { weekStartsOn: 0 });
    return eachDayOfInterval({ start, end });
  }, [currentMonth]);

  const prevMonth = () => setCurrentMonth(subMonths(currentMonth, 1));
  const nextMonth = () => setCurrentMonth(addMonths(currentMonth, 1));

  return (
    <div className="bg-white rounded-[1.5rem] sm:rounded-[2.5rem] shadow-sm border border-slate-100 overflow-hidden p-4 sm:p-8">
      <div className="flex items-center justify-between mb-6 sm:mb-8">
        <div className="flex gap-1 sm:gap-2">
          <button onClick={prevMonth} className="p-1.5 sm:p-2 hover:bg-slate-50 rounded-full transition-colors cursor-pointer">
            <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6 text-slate-400" />
          </button>
          <button onClick={nextMonth} className="p-1.5 sm:p-2 hover:bg-slate-50 rounded-full transition-colors cursor-pointer">
            <ChevronRight className="w-5 h-5 sm:w-6 sm:h-6 text-slate-400" />
          </button>
        </div>
        <button 
          onClick={() => setCurrentMonth(new Date())}
          className="text-[10px] sm:text-xs font-bold text-black uppercase tracking-widest font-label cursor-pointer"
        >
          오늘
        </button>
      </div>

      <div className="grid grid-cols-7 gap-y-2 sm:gap-y-4 text-center">
        {['일', '월', '화', '수', '목', '금', '토'].map((day, idx) => (
          <div key={day} className={cn(
            "text-[9px] sm:text-[10px] font-bold uppercase tracking-widest mb-2 sm:mb-4",
            idx === 0 ? "text-red-400" : idx === 6 ? "text-blue-400" : "text-slate-300"
          )}>
            {day}
          </div>
        ))}
        
        {days.map((day, i) => {
          const dateKey = format(day, 'yyyy-MM-dd');
          const dayLectures = lectures.filter(l => l.date === dateKey);
          const holidayName = HOLIDAYS_2026[dateKey];
          const isCurrentMonth = isSameMonth(day, currentMonth);
          const isToday = isSameDay(day, new Date());
          const isSunday = day.getDay() === 0;
          const isSaturday = day.getDay() === 6;

          return (
            <div key={i} className="h-16 sm:h-20 flex flex-col items-center justify-start relative group">
              <div className="flex flex-col items-center">
                <span className={cn(
                  "w-6 h-6 sm:w-8 sm:h-8 flex items-center justify-center text-xs sm:text-sm font-bold rounded-full transition-all",
                  !isCurrentMonth ? "text-slate-200" : (isSunday || holidayName) ? "text-red-500" : isSaturday ? "text-blue-500" : "text-slate-600",
                  isToday ? "bg-black text-white shadow-lg shadow-slate-200" : "group-hover:bg-slate-50"
                )}>
                  {format(day, 'd')}
                </span>
                {holidayName && isCurrentMonth && (
                  <span className="text-[6px] sm:text-[8px] text-red-400 font-bold mt-0.5 leading-none">{holidayName}</span>
                )}
              </div>
              
              <div className="mt-1 flex flex-col gap-1 w-full px-0.5 sm:px-1">
                {dayLectures.slice(0, 2).map((l, idx) => (
                  <button 
                    key={l.id} 
                    onClick={() => onLectureClick(l.id)}
                    className="text-[7px] sm:text-[8px] truncate bg-slate-100 text-slate-900 px-1.5 py-1 rounded-md font-bold hover:bg-black hover:text-white transition-all text-left cursor-pointer hover:scale-[1.05] active:scale-95 shadow-sm hover:shadow-md border border-transparent hover:border-black/10"
                    title={`${l.instructor} - ${l.title}`}
                  >
                    <span className="font-black">[{l.instructor}]</span> {l.title}
                  </button>
                ))}
                {dayLectures.length > 2 && (
                  <div className="text-[7px] sm:text-[8px] text-slate-400 font-bold text-center">+{dayLectures.length - 2}</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LectureModal({ lecture, onClose, onSave }: { 
  lecture: Lecture | null, 
  onClose: () => void, 
  onSave: (data: Partial<Lecture>) => void 
}) {
  const getInitialData = (l: Lecture | null): Partial<Lecture> => ({
    title: l?.title || '',
    instructor: l?.instructor || '',
    description: l?.description || '',
    isHtmlMode: l?.isHtmlMode || false,
    date: l?.date || format(new Date(), 'yyyy-MM-dd'),
    startTime: l?.startTime || '09:00',
    endTime: l?.endTime || '10:30',
    location: l?.location || '',
    feeType: l?.feeType || 'free',
    feeAmount: l?.feeAmount || 0,
  });

  const [formData, setFormData] = useState<Partial<Lecture>>(() => getInitialData(lecture));

  const quillRef = useRef<any>(null);

  const imageHandler = () => {
    const input = document.createElement('input');
    input.setAttribute('type', 'file');
    input.setAttribute('accept', 'image/*');
    input.click();

    input.onchange = async () => {
      const file = input.files?.[0];
      if (file) {
        try {
          const storageRef = ref(storage, `lectures/${Date.now()}_${file.name}`);
          const snapshot = await uploadBytes(storageRef, file);
          const url = await getDownloadURL(snapshot.ref);
          
          const quill = quillRef.current?.getEditor();
          const range = quill?.getSelection();
          if (quill && range) {
            quill.insertEmbed(range.index, 'image', url);
          }
        } catch (error) {
          console.error('Image upload failed:', error);
          alert('이미지 업로드에 실패했습니다.');
        }
      }
    };
  };

  const quillModules = useMemo(() => ({
    toolbar: {
      container: [
        [{ header: [1, 2, false] }],
        ['bold', 'italic', 'underline', 'strike', 'blockquote'],
        [{ list: 'ordered' }, { list: 'bullet' }],
        ['link', 'image'],
        ['clean'],
      ],
      handlers: {
        image: imageHandler,
      },
    },
  }), []);

  useEffect(() => {
    setFormData(getInitialData(lecture));
  }, [lecture]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title || !formData.instructor || !formData.date || !formData.startTime || !formData.endTime) {
      alert('필수 정보를 모두 입력해주세요.');
      return;
    }
    
    // Simple time validation
    if (formData.startTime >= formData.endTime!) {
      alert('종료 시간은 시작 시간보다 늦어야 합니다.');
      return;
    }

    onSave(formData);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-300">
      <div className="w-full max-w-lg bg-white rounded-t-[2.5rem] sm:rounded-[2.5rem] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-6 sm:px-8 pt-6 sm:pt-8 pb-3 sm:pb-4 flex justify-between items-center">
          <h2 className="text-xl sm:text-2xl font-black tracking-tight font-headline">
            {lecture ? '강의 수정' : '새 강의 등록'}
          </h2>
          <button onClick={onClose} className="p-2 hover:bg-slate-50 rounded-full transition-colors cursor-pointer">
            <X className="w-5 h-5 sm:w-6 sm:h-6 text-slate-400" />
          </button>
        </div>

        <div className="px-6 sm:px-8 pb-8 sm:pb-10 overflow-y-auto">
          <form onSubmit={handleSubmit} className="space-y-6 sm:space-y-8">
            <div className="space-y-1 sm:space-y-2">
              <label className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-400 ml-1 font-label">강의 제목 *</label>
              <input 
                type="text"
                value={formData.title}
                onChange={e => setFormData({ ...formData, title: e.target.value })}
                placeholder="예: 현대 도시주의론"
                className="w-full px-0 py-2 sm:py-3 bg-transparent border-b-2 border-slate-100 focus:border-black focus:ring-0 text-base sm:text-lg font-bold transition-all placeholder:text-slate-200 placeholder:font-normal"
                required
              />
            </div>

            <div className="space-y-1 sm:space-y-2">
              <label className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-400 ml-1 font-label">강사 이름 *</label>
              <input 
                type="text"
                value={formData.instructor}
                onChange={e => setFormData({ ...formData, instructor: e.target.value })}
                placeholder="예: 홍길동 박사"
                className="w-full px-0 py-2 sm:py-3 bg-transparent border-b-2 border-slate-100 focus:border-black focus:ring-0 text-sm sm:text-base font-bold transition-all placeholder:text-slate-200 placeholder:font-normal"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-4 sm:gap-6">
              <div className="space-y-1 sm:space-y-2">
                <label className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-400 ml-1 font-label">수강료 구분 *</label>
                <div className="flex gap-2 p-1 bg-slate-50 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, feeType: 'free' })}
                    className={cn(
                      "flex-1 py-2 text-xs font-bold rounded-lg transition-all cursor-pointer",
                      formData.feeType === 'free' ? "bg-white text-black shadow-sm" : "text-slate-400"
                    )}
                  >
                    무료
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, feeType: 'paid' })}
                    className={cn(
                      "flex-1 py-2 text-xs font-bold rounded-lg transition-all cursor-pointer",
                      formData.feeType === 'paid' ? "bg-white text-black shadow-sm" : "text-slate-400"
                    )}
                  >
                    유료
                  </button>
                </div>
              </div>
              {formData.feeType === 'paid' && (
                <div className="space-y-1 sm:space-y-2 animate-in slide-in-from-left-2 duration-200">
                  <label className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-400 ml-1 font-label">금액 (원) *</label>
                  <input 
                    type="number"
                    value={formData.feeAmount}
                    onChange={e => setFormData({ ...formData, feeAmount: parseInt(e.target.value) || 0 })}
                    placeholder="예: 50000"
                    className="w-full px-0 py-2 sm:py-3 bg-transparent border-b-2 border-slate-100 focus:border-black focus:ring-0 text-sm sm:text-base font-bold transition-all"
                    required
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4 sm:gap-6">
              <div className="space-y-1 sm:space-y-2">
                <label className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-400 ml-1 font-label">날짜 *</label>
                <input 
                  type="date"
                  value={formData.date}
                  onChange={e => setFormData({ ...formData, date: e.target.value })}
                  className="w-full px-0 py-2 sm:py-3 bg-transparent border-b-2 border-slate-100 focus:border-black focus:ring-0 text-sm sm:text-base font-bold transition-all"
                  required
                />
              </div>
              <div className="space-y-1 sm:space-y-2">
                <label className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-400 ml-1 font-label">장소</label>
                <input 
                  type="text"
                  value={formData.location}
                  onChange={e => setFormData({ ...formData, location: e.target.value })}
                  placeholder="예: B홀 402호"
                  className="w-full px-0 py-2 sm:py-3 bg-transparent border-b-2 border-slate-100 focus:border-black focus:ring-0 text-sm sm:text-base font-bold transition-all placeholder:text-slate-200 placeholder:font-normal"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:gap-6">
              <div className="space-y-1 sm:space-y-2">
                <label className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-400 ml-1 font-label">시작 시간 *</label>
                <input 
                  type="time"
                  value={formData.startTime}
                  onChange={e => setFormData({ ...formData, startTime: e.target.value })}
                  className="w-full px-0 py-2 sm:py-3 bg-transparent border-b-2 border-slate-100 focus:border-black focus:ring-0 text-sm sm:text-base font-bold transition-all"
                  required
                />
              </div>
              <div className="space-y-1 sm:space-y-2">
                <label className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-400 ml-1 font-label">종료 시간 *</label>
                <input 
                  type="time"
                  value={formData.endTime}
                  onChange={e => setFormData({ ...formData, endTime: e.target.value })}
                  className="w-full px-0 py-2 sm:py-3 bg-transparent border-b-2 border-slate-100 focus:border-black focus:ring-0 text-sm sm:text-base font-bold transition-all"
                  required
                />
              </div>
            </div>

            <div className="space-y-1 sm:space-y-2">
              <div className="flex items-center justify-between ml-1">
                <label className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-400 font-label">강의 개요</label>
                <div className="flex items-center gap-2">
                  <span className="text-[9px] sm:text-[10px] font-bold text-slate-400 font-label">HTML 모드</span>
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, isHtmlMode: !formData.isHtmlMode })}
                    className={cn(
                      "w-8 h-4 rounded-full transition-colors relative cursor-pointer",
                      formData.isHtmlMode ? "bg-black" : "bg-slate-200"
                    )}
                  >
                    <div className={cn(
                      "absolute top-0.5 w-3 h-3 bg-white rounded-full transition-transform",
                      formData.isHtmlMode ? "translate-x-4" : "translate-x-0.5"
                    )} />
                  </button>
                </div>
              </div>
              
              <div className="quill-container">
                {formData.isHtmlMode ? (
                  <textarea
                    value={formData.description}
                    onChange={e => setFormData({ ...formData, description: e.target.value })}
                    placeholder="HTML 코드를 직접 입력하거나 붙여넣으세요."
                    className="w-full min-h-[200px] p-4 bg-slate-50 border-2 border-slate-100 rounded-xl focus:border-black focus:ring-0 text-xs font-mono transition-all leading-normal"
                  />
                ) : (
                  <ReactQuill 
                    {...{ ref: quillRef } as any}
                    theme="snow"
                    value={formData.description}
                    onChange={value => setFormData({ ...formData, description: value })}
                    modules={quillModules}
                    placeholder="강의에 대한 상세 설명을 입력하세요 (이미지 업로드 및 HTML 지원)"
                    className="bg-transparent border-b-2 border-slate-100 focus-within:border-black transition-all"
                  />
                )}
              </div>
            </div>

            <button 
              type="submit"
              className="w-full py-4 sm:py-5 bg-black text-white rounded-2xl font-bold text-base sm:text-lg shadow-xl shadow-slate-200 hover:bg-slate-800 active:scale-95 transition-all flex items-center justify-center gap-2"
            >
              {lecture ? '수정 완료' : '일정 생성하기'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
