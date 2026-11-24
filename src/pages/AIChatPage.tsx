import { ChatWorkspace } from '../components/ChatWorkspace';

export default function AIChatPage() {
  return (
    <ChatWorkspace
      title="AI Chat"
      subtitle="Fast conversational assistant powered by Groq with task-aware automatic model selection and manual selection from Groq’s live catalogue."
      disclosure="Prompts are sent through our server using GROQ_API_KEY. Auto mode uses ArchiverPlaceOxo’s task-aware selector across live Groq chat models; the exact Groq model ID used appears below each reply. Conversation history stays only in your browser."
    />
  );
}
