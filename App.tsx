import React, { useState, useEffect, useRef, useCallback } from 'react';

// This tells TypeScript that the 'firebase' global variable exists,
// since it's included via a <script> tag in index.html.
declare var firebase: any;

// --- FIREBASE CONFIG & INITIALIZATION ---
// Replace with your actual Firebase project configuration
const firebaseConfig = {
    apiKey: "AIzaSyBnmKFoHNQ5NcRS__5dZcwO5R9zGTAdBJg",
      authDomain: "biogram-app-c0327.firebaseapp.com",
        databaseURL: "https://biogram-app-c0327-default-rtdb.firebaseio.com",
          projectId: "biogram-app-c0327",
            storageBucket: "biogram-app-c0327.firebasestorage.app",
              messagingSenderId: "473268998923",
                appId: "1:473268998923:web:7ec82efe7ebe088e16c80e"
};


// Initialize Firebase
if (!firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}

const auth = firebase.auth();
const db = firebase.database();

// WebRTC STUN servers configuration
const servers = {
  iceServers: [

    {
      urls: ['stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302'],
    },
  ],
  iceCandidatePoolSize: 10,
};

// --- TYPE DEFINITIONS ---
type User = {
  uid: string;
  email: string | null;
};

type UserData = {
  uid: string;
  displayName: string;
  username: string;
  email: string | null;
  blockedUsers?: { [key: string]: true };
};

type ChatMessage = {
  id: string;
  senderId: string;
  text: string;
  timestamp: number;
};

// --- HELPER & ICON COMPONENTS ---
const LoadingSpinner: React.FC = () => (
  <div className="flex items-center justify-center h-full bg-[#f0f2f5]">
    <div className="animate-spin rounded-full h-16 w-16 border-t-2 border-b-2 border-[#005c97]"></div>
  </div>
);

const UserAvatar: React.FC<{ name: string }> = ({ name }) => (
    <div className="w-12 h-12 rounded-full bg-gray-300 flex items-center justify-center text-xl font-bold text-white bg-[#34B7F1]">
        {name ? name.charAt(0).toUpperCase() : '?'}
    </div>
);

// --- MAIN APP COMPONENT ---
const App: React.FC = () => {
    // --- STATE MANAGEMENT ---
    const [loading, setLoading] = useState(true);
    const [user, setUser] = useState<User | null>(null);
    const [userData, setUserData] = useState<UserData | null>(null);

    const [currentView, setCurrentView] = useState('auth'); // auth, main, chat, video-call, voice-call
    const [activePanel, setActivePanel] = useState('chats'); // chats, updates, calls
    const [activeModal, setActiveModal] = useState<string | null>(null);

    const [currentChatPartner, setCurrentChatPartner] = useState<UserData | null>(null);
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    
    const [contacts, setContacts] = useState<UserData[]>([]);
    const [friendRequests, setFriendRequests] = useState<any[]>([]);
    const [callLogs, setCallLogs] = useState<any[]>([]);

    const [errorMessage, setErrorMessage] = useState('');

    // --- WEBRTC & MEDIA REFS ---
    const pc = useRef<RTCPeerConnection | null>(null);
    const localStream = useRef<MediaStream | null>(null);
    const remoteStream = useRef<MediaStream | null>(null);
    const localVideoRef = useRef<HTMLVideoElement>(null);
    const remoteVideoRef = useRef<HTMLVideoElement>(null);
    const remoteAudioRef = useRef<HTMLAudioElement>(null);
    
    const [callData, setCallData] = useState<any>(null);
    const [incomingCall, setIncomingCall] = useState<any>(null);
    const callListeners = useRef<any>({});


    // --- AUTHENTICATION EFFECT ---
    useEffect(() => {
        const unsubscribe = auth.onAuthStateChanged(async (firebaseUser: any) => {
            if (firebaseUser) {
                const userProfileRef = db.ref(`users/${firebaseUser.uid}`);
                userProfileRef.on('value', (snapshot: any) => {
                    if (snapshot.exists()) {
                        const profile = snapshot.val();
                        setUser({ uid: firebaseUser.uid, email: firebaseUser.email });
                        setUserData(profile);
                        setCurrentView('main');
                        setActiveModal(null);
                    } else {
                        // User is authenticated but hasn't set up their profile yet
                        setUser({ uid: firebaseUser.uid, email: firebaseUser.email });
                        setActiveModal('profile-setup');
                    }
                });
            } else {
                setUser(null);
                setUserData(null);
                setCurrentView('auth');
                // Clean up state on logout
                setContacts([]);
                setFriendRequests([]);
                setCallLogs([]);
                setMessages([]);
            }
            setLoading(false);
        });
        return () => unsubscribe();
    }, []);

    // --- DATABASE LISTENERS ---
    useEffect(() => {
        if (!userData) return;

        // Listen for contacts
        const contactsRef = db.ref(`contacts/${userData.uid}`);
        contactsRef.on('value', async (snapshot: any) => {
            if (!snapshot.exists()) {
                setContacts([]);
                return;
            };
            const contactUids = Object.keys(snapshot.val());
            const contactPromises = contactUids.map(uid => db.ref(`users/${uid}`).once('value'));
            const contactSnapshots = await Promise.all(contactPromises);
            const contactData = contactSnapshots.map(snap => snap.val()).filter(Boolean);
            setContacts(contactData);
        });

        // Listen for friend requests
        const requestsRef = db.ref(`requests/${userData.uid}`);
        requestsRef.on('value', async (snapshot: any) => {
             if (!snapshot.exists()) {
                setFriendRequests([]);
                return;
            };
            const requestData = snapshot.val();
            const requesterUids = Object.keys(requestData);
            const requestPromises = requesterUids.map(uid => db.ref(`users/${uid}`).once('value'));
            const requestSnapshots = await Promise.all(requestPromises);
            const requestsWithUserData = requestSnapshots.map(snap => snap.val()).filter(Boolean);
            setFriendRequests(requestsWithUserData);
        });

        // Listen for incoming calls
        const callRef = db.ref(`calls/${userData.uid}`);
        const incomingCallListener = (snapshot: any) => {
            const call = snapshot.val();
            const wasReceivingCall = incomingCall;

            if (call && call.offer) {
                setIncomingCall(call);
                setActiveModal('incoming-call');
                const ringtone = document.getElementById('ringtone') as HTMLAudioElement;
                if (ringtone) ringtone.play();
            } else if (wasReceivingCall) {
                // Call document was removed, meaning the caller canceled.
                const ringtone = document.getElementById('ringtone') as HTMLAudioElement;
                if (ringtone) {
                    ringtone.pause();
                    ringtone.currentTime = 0;
                }
                setActiveModal(null);
                setIncomingCall(null);
            }
        };
        callRef.on('value', incomingCallListener);


        return () => {
            contactsRef.off();
            requestsRef.off();
            callRef.off('value', incomingCallListener);
        };

    }, [userData, incomingCall]);

    // --- CHAT MESSAGE LISTENER ---
    useEffect(() => {
        if (!currentChatPartner || !userData) return;

        const uids = [userData.uid, currentChatPartner.uid].sort();
        const chatId = uids.join('_');
        const messagesRef = db.ref(`messages/${chatId}`).orderByChild('timestamp').limitToLast(50);

        const listener = messagesRef.on('value', (snapshot: any) => {
            const messagesData: ChatMessage[] = [];
            snapshot.forEach((childSnapshot: any) => {
                messagesData.push({ id: childSnapshot.key, ...childSnapshot.val() });
            });
            setMessages(messagesData);
        });

        return () => messagesRef.off('value', listener);
    }, [currentChatPartner, userData]);


    // --- UI/VIEW HANDLERS ---
    const handleSelectChat = (partner: UserData) => {
        setCurrentChatPartner(partner);
        setCurrentView('chat');
    };
    
    // --- AUTH HANDLERS ---
    const handleSignup = async (email: string, pass: string) => {
        try {
            setErrorMessage('');
            await auth.createUserWithEmailAndPassword(email, pass);
        } catch (error: any) {
             switch (error.code) {
                case 'auth/email-already-in-use':
                    setErrorMessage('This email address is already in use.');
                    break;
                case 'auth/invalid-email':
                    setErrorMessage('Please enter a valid email address.');
                    break;
                case 'auth/weak-password':
                    setErrorMessage('Password should be at least 6 characters long.');
                    break;
                default:
                    setErrorMessage('An unexpected error occurred. Please try again.');
                    console.error("Signup Error:", error);
                    break;
            }
        }
    };

    const handleLogin = async (email: string, pass: string) => {
        try {
            setErrorMessage('');
            await auth.signInWithEmailAndPassword(email, pass);
        } catch (error: any) {
            switch (error.code) {
                case 'auth/user-not-found':
                case 'auth/wrong-password':
                case 'auth/invalid-credential':
                    setErrorMessage('Invalid email or password.');
                    break;
                case 'auth/invalid-email':
                    setErrorMessage('Please enter a valid email address.');
                    break;
                default:
                    setErrorMessage('An unexpected error occurred. Please try again.');
                    console.error("Login Error:", error);
                    break;
            }
        }
    };
    
    const handleLogout = () => {
        auth.signOut();
    };

    const handleSetProfile = async (displayName: string, username: string) => {
        if (!user) return;
        username = username.toLowerCase();
        
        // Check for username uniqueness
        const usernameRef = db.ref(`usernames/${username}`);
        const snapshot = await usernameRef.once('value');
        if (snapshot.exists()) {
             setErrorMessage("Username is already taken.");
             return;
        }

        const newUserProfile: UserData = {
            uid: user.uid,
            displayName,
            username,
            email: user.email,
        };

        // Use a multi-path update to ensure atomicity
        const updates: { [key: string]: any } = {};
        updates[`/users/${user.uid}`] = newUserProfile;
        updates[`/usernames/${username}`] = user.uid;

        await db.ref().update(updates);
        setUserData(newUserProfile);
        setActiveModal(null);
        setCurrentView('main');
    };

    // --- FRIEND & CONTACT HANDLERS ---
    const handleSendFriendRequest = async (username: string) => {
        if (!userData) return;
        username = username.toLowerCase();
        if(username === userData?.username) {
            alert("You can't add yourself!");
            return;
        }

        const usernameRef = db.ref(`usernames/${username}`);
        const snapshot = await usernameRef.once('value');
        if (!snapshot.exists()) {
            alert("User not found.");
            return;
        }

        const recipientUid = snapshot.val();
        await db.ref(`requests/${recipientUid}/${userData?.uid}`).set(true);
        alert("Friend request sent!");
        setActiveModal(null);
    };

    const handleFriendRequest = async (requesterUid: string, accept: boolean) => {
        if (!userData) return;

        const requestRef = db.ref(`requests/${userData.uid}/${requesterUid}`);
        await requestRef.remove();

        if (accept) {
            const updates: { [key: string]: any } = {};
            updates[`/contacts/${userData.uid}/${requesterUid}`] = true;
            updates[`/contacts/${requesterUid}/${userData.uid}`] = true;
            await db.ref().update(updates);
        }
    };

    // --- MESSAGING HANDLERS ---
    const handleSendMessage = async (text: string) => {
        if (!text.trim() || !userData || !currentChatPartner) return;
        
        const uids = [userData.uid, currentChatPartner.uid].sort();
        const chatId = uids.join('_');
        
        const message = {
            senderId: userData.uid,
            text: text,
            timestamp: firebase.database.ServerValue.TIMESTAMP
        };

        await db.ref(`messages/${chatId}`).push(message);
    };

    // --- WEBRTC CALL HANDLERS ---
    const endCall = useCallback(async () => {
        console.log("Ending call and cleaning up listeners.");
        
        // Detach all Firebase listeners
        if (callListeners.current.answer) {
            callListeners.current.answer.ref.off('value', callListeners.current.answer.listener);
        }
        if (callListeners.current.localIce) {
            callListeners.current.localIce.ref.off('child_added', callListeners.current.localIce.listener);
        }
        callListeners.current = {};

        // Close PeerConnection
        if (pc.current) {
            pc.current.close();
            pc.current = null;
        }

        // Stop media streams
        localStream.current?.getTracks().forEach(track => track.stop());
        localStream.current = null;
        remoteStream.current = null;
        if(localVideoRef.current) localVideoRef.current.srcObject = null;
        if(remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
        if(remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
        
        // Clean up database entries
        if (callData && userData) {
             const otherUserId = callData.callerId === userData.uid ? currentChatPartner?.uid : callData.callerId;
             if (userData.uid) {
                await db.ref(`calls/${userData.uid}`).remove();
                await db.ref(`iceCandidates/${userData.uid}`).remove();
             }
             if (otherUserId) {
                await db.ref(`calls/${otherUserId}`).remove();
                await db.ref(`iceCandidates/${otherUserId}`).remove();
             }
        }
        
        // Reset state
        setCallData(null);
        setCurrentView('main');
    }, [userData, callData, currentChatPartner]);

    const startCall = useCallback(async (callee: UserData, isVideo: boolean) => {
        if (!userData) return;
        
        await endCall(); // Clean up any previous call state first

        pc.current = new RTCPeerConnection(servers);

        localStream.current = await navigator.mediaDevices.getUserMedia({ video: isVideo, audio: true });
        localStream.current.getTracks().forEach(track => pc.current?.addTrack(track, localStream.current!));
        if (localVideoRef.current) localVideoRef.current.srcObject = localStream.current;

        pc.current.ontrack = (event) => {
            remoteStream.current = event.streams[0];
            if (isVideo && remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream.current;
            else if (!isVideo && remoteAudioRef.current) remoteAudioRef.current.srcObject = remoteStream.current;
        };

        const offerDescription = await pc.current.createOffer();
        await pc.current.setLocalDescription(offerDescription);

        const callPayload = {
            callerId: userData.uid,
            callerName: userData.displayName,
            isVideo,
            offer: { sdp: offerDescription.sdp, type: offerDescription.type },
        };

        await db.ref(`calls/${callee.uid}`).set(callPayload);
        setCallData(callPayload);
        setCurrentView(isVideo ? 'video-call' : 'voice-call');

        // Listen for the answer on the CALLER's call document
        const answerRef = db.ref(`calls/${userData.uid}`);
        const answerListener = async (snapshot: any) => {
            const data = snapshot.val();
            if (!pc.current) return;
            if (data && data.answer && !pc.current.currentRemoteDescription) {
                const answerDescription = new RTCSessionDescription(data.answer);
                await pc.current.setRemoteDescription(answerDescription);
            }
            if (!data) { // Call document deleted = call ended/rejected
                endCall();
            }
        };
        answerRef.on('value', answerListener);
        callListeners.current.answer = { ref: answerRef, listener: answerListener };

        // Handle ICE candidates
        const localIceRef = db.ref(`iceCandidates/${userData.uid}`);
        const remoteIceRef = db.ref(`iceCandidates/${callee.uid}`);
        
        pc.current.onicecandidate = event => {
            event.candidate && remoteIceRef.push(event.candidate.toJSON());
        };
        
        const localIceListener = (snapshot: any) => {
            if (pc.current) {
                pc.current.addIceCandidate(new RTCIceCandidate(snapshot.val()));
            }
        };
        localIceRef.on('child_added', localIceListener);
        callListeners.current.localIce = { ref: localIceRef, listener: localIceListener };

    }, [userData, endCall]);

    const answerCall = useCallback(async () => {
        if (!userData || !incomingCall) return;
        await endCall(); // Clean up any previous call state

        const ringtone = document.getElementById('ringtone') as HTMLAudioElement;
        if(ringtone) {
            ringtone.pause();
            ringtone.currentTime = 0;
        }
        setActiveModal(null);
        
        pc.current = new RTCPeerConnection(servers);

        localStream.current = await navigator.mediaDevices.getUserMedia({ video: incomingCall.isVideo, audio: true });
        localStream.current.getTracks().forEach(track => pc.current?.addTrack(track, localStream.current!));
        if (localVideoRef.current) localVideoRef.current.srcObject = localStream.current;

        pc.current.ontrack = (event) => {
            remoteStream.current = event.streams[0];
            if (incomingCall.isVideo && remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream.current;
            else if (!incomingCall.isVideo && remoteAudioRef.current) remoteAudioRef.current.srcObject = remoteStream.current;
        };

        await pc.current.setRemoteDescription(new RTCSessionDescription(incomingCall.offer));

        const answerDescription = await pc.current.createAnswer();
        await pc.current.setLocalDescription(answerDescription);

        const answer = { type: answerDescription.type, sdp: answerDescription.sdp };
        await db.ref(`calls/${incomingCall.callerId}`).update({ answer });
        
        setCallData(incomingCall);
        setCurrentView(incomingCall.isVideo ? 'video-call' : 'voice-call');

        // Handle ICE candidates
        const localIceRef = db.ref(`iceCandidates/${userData.uid}`);
        const remoteIceRef = db.ref(`iceCandidates/${incomingCall.callerId}`);
        pc.current.onicecandidate = event => {
            event.candidate && remoteIceRef.push(event.candidate.toJSON());
        };

        const localIceListener = (snapshot: any) => {
            if (pc.current) {
                pc.current.addIceCandidate(new RTCIceCandidate(snapshot.val()));
            }
        };
        localIceRef.on('child_added', localIceListener);
        callListeners.current.localIce = { ref: localIceRef, listener: localIceListener };

        // Clean up original offer document
        await db.ref(`calls/${userData.uid}`).remove();
        setIncomingCall(null);

    }, [userData, incomingCall, endCall]);

    const rejectCall = async () => {
        if (!userData || !incomingCall) return;
        
        const ringtone = document.getElementById('ringtone') as HTMLAudioElement;
        if(ringtone) {
            ringtone.pause();
            ringtone.currentTime = 0;
        }

        // Removing documents will trigger listeners on the other end to terminate the call
        await db.ref(`calls/${incomingCall.callerId}`).remove();
        await db.ref(`calls/${userData.uid}`).remove();
        
        setActiveModal(null);
        setIncomingCall(null);
    }
    
    // --- RENDER LOGIC ---
    if (loading) {
        return <div className="bg-gray-300 flex items-center justify-center min-h-screen"><LoadingSpinner /></div>;
    }

    const AuthForm = ({ isLogin }: { isLogin: boolean}) => {
        const [formState, setFormState] = useState({email: '', password: ''});
        const [showLogin, setShowLogin] = useState(isLogin);

        const handleSubmit = (e: React.FormEvent) => {
            e.preventDefault();
            if (showLogin) {
                handleLogin(formState.email, formState.password);
            } else {
                handleSignup(formState.email, formState.password);
            }
        };

        return (
             <div id="auth-view" className="view flex flex-col h-full bg-white p-6 justify-center">
                <h1 className="text-4xl font-bold text-[#005c97] text-center my-10">biogram</h1>
                <form onSubmit={handleSubmit} id={showLogin ? "login-form" : "signup-form"} className="w-full flex flex-col gap-4">
                    <input type="email" placeholder="Email" value={formState.email} onChange={e => setFormState({...formState, email: e.target.value})} className="p-3 border border-[#e9edef] rounded-md focus:ring-2 focus:ring-[#34B7F1] outline-none" required />
                    <input type="password" placeholder="Password" value={formState.password} onChange={e => setFormState({...formState, password: e.target.value})} className="p-3 border border-[#e9edef] rounded-md focus:ring-2 focus:ring-[#34B7F1] outline-none" required />
                    <div className="text-red-500 text-sm min-h-[1.25rem]">{errorMessage}</div>
                    <button type="submit" className="bg-[#008069] text-white p-3 rounded-md font-bold hover:bg-opacity-90 transition-colors">{showLogin ? 'Log In' : 'Sign Up'}</button>
                    <p className="text-center text-sm">
                        {showLogin ? "Don't have an account?" : "Already have an account?"}
                        <a href="#" onClick={(e) => { e.preventDefault(); setShowLogin(!showLogin); setErrorMessage(''); }} className="text-[#00a8e8] hover:underline ml-1">{showLogin ? 'Sign up' : 'Log In'}</a>
                    </p>
                </form>
            </div>
        )
    };

    const renderContent = () => {
        switch (currentView) {
            case 'auth':
                return <AuthForm isLogin={true} />;
            case 'main':
                return (
                    <div id="main-view" className="view flex flex-col h-full w-full">
                        <header className="main-header bg-[#005c97] text-[#f0f2f5] shadow-md z-10">
                            <div className="header-top flex justify-between items-center p-3">
                                <h1 className="text-xl font-semibold">biogram</h1>
                                <div className="flex items-center gap-2">
                                    <button id="add-friend-btn" onClick={() => setActiveModal('add-friend')} className="icon-btn p-2 rounded-full hover:bg-white/10">
                                        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7.5" r="4.5"></circle><line x1="20" y1="8" x2="20" y2="14"></line><line x1="17" y1="11" x2="23" y2="11"></line></svg>
                                    </button>
                                    <button id="menu-btn" onClick={() => setActiveModal('profile-view')} className="icon-btn p-2 rounded-full hover:bg-white/10">
                                        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="1"></circle><circle cx="12" cy="5" r="1"></circle><circle cx="12" cy="19" r="1"></circle></svg>
                                    </button>
                                </div>
                            </div>
                            <nav className="header-nav flex">
                                <div id="nav-home" onClick={() => setActivePanel('chats')} className={`nav-tab flex-1 p-3 text-center font-bold border-b-4 cursor-pointer ${activePanel === 'chats' ? 'border-[#34B7F1] text-[#34B7F1]' : 'border-transparent hover:bg-white/10'}`}>CHATS</div>
                                <div id="nav-notifications" onClick={() => setActivePanel('updates')} className={`nav-tab flex-1 p-3 text-center font-bold border-b-4 cursor-pointer flex justify-center items-center gap-2 ${activePanel === 'updates' ? 'border-[#34B7F1] text-[#34B7F1]' : 'border-transparent hover:bg-white/10'}`}>
                                    UPDATES {friendRequests.length > 0 && <span className="badge bg-red-500 text-white text-xs rounded-full px-1.5 py-0.5">{friendRequests.length}</span>}
                                </div>
                                <div id="nav-calls" onClick={() => setActivePanel('calls')} className={`nav-tab flex-1 p-3 text-center font-bold border-b-4 cursor-pointer ${activePanel === 'calls' ? 'border-[#34B7F1] text-[#34B7F1]' : 'border-transparent hover:bg-white/10'}`}>CALLS</div>
                            </nav>
                        </header>
                        <main id="main-content" className="flex-1 overflow-y-auto bg-[#f0f2f5]">
                            {activePanel === 'chats' && <div id="home-content">{contacts.map(contact => (
                                <div key={contact.uid} onClick={() => handleSelectChat(contact)} className="list-item flex items-center p-3 gap-4 border-b border-[#e9edef] hover:bg-gray-100 cursor-pointer">
                                    <UserAvatar name={contact.displayName} />
                                    <div className="flex-1">
                                        <p className="font-semibold text-[#111b21]">{contact.displayName}</p>
                                        <p className="text-sm text-[#667781] truncate">@{contact.username}</p>
                                    </div>
                                </div>
                            ))}</div>}
                            {activePanel === 'updates' && <div id="notifications-content">{friendRequests.map(req => (
                                <div key={req.uid} className="list-item flex items-center p-3 gap-4 border-b border-[#e9edef]">
                                    <UserAvatar name={req.displayName}/>
                                    <div className="flex-1">
                                        <p className="font-semibold text-[#111b21]">{req.displayName}</p>
                                        <p className="text-sm text-[#667781]">@{req.username} sent you a friend request.</p>
                                    </div>
                                    <div className="flex gap-2">
                                        <button onClick={() => handleFriendRequest(req.uid, true)} className="bg-green-500 text-white px-3 py-1 text-sm rounded hover:bg-green-600">Accept</button>
                                        <button onClick={() => handleFriendRequest(req.uid, false)} className="bg-red-500 text-white px-3 py-1 text-sm rounded hover:bg-red-600">Reject</button>
                                    </div>
                                </div>
                            ))}</div>}
                            {activePanel === 'calls' && <div id="calls-content">{/* Call logs would be displayed here */}</div>}
                        </main>
                    </div>
                );
            case 'chat':
                return (
                     <div id="chat-view" className="view flex flex-col h-full w-full">
                        <header className="chat-header flex items-center p-2 bg-[#005c97] text-[#f0f2f5] gap-3 shadow-md z-10">
                            <button id="back-to-main-btn" onClick={() => setCurrentView('main')} className="icon-btn p-2 rounded-full hover:bg-white/10">
                                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                            </button>
                            {currentChatPartner && <UserAvatar name={currentChatPartner.displayName} />}
                            <div className="flex-1">
                                <p className="font-semibold">{currentChatPartner?.displayName}</p>
                                <p className="text-xs">@{currentChatPartner?.username}</p>
                            </div>
                            <div className="flex items-center">
                                <button id="voice-call-btn" onClick={() => startCall(currentChatPartner!, false)} className="icon-btn p-2 rounded-full hover:bg-white/10">
                                    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>
                                </button>
                                <button id="video-call-btn" onClick={() => startCall(currentChatPartner!, true)} className="icon-btn p-2 rounded-full hover:bg-white/10">
                                    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect></svg>
                                </button>
                            </div>
                        </header>
                        <div id="chat-messages" className="flex-1 overflow-y-auto p-4 bg-[#e5ddd5] bg-[url('data:image/svg+xml,%3Csvg_width=\'40\'_height=\'40\'_viewBox=\'0_0_40_40\'_xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cg_fill=\'%23bdbdbd\'_fill-opacity=\'0.15\'_fill-rule=\'evenodd\'%3E%3Cpath_d=\'M0_40L40_0H20L0_20M40_40V20L20_40\'/%3E%3C/g%3E%3C/svg%3E')]">
                            {messages.map(msg => (
                                <div key={msg.id} className={`flex mb-2 ${msg.senderId === userData?.uid ? 'justify-end' : 'justify-start'}`}>
                                    <div className={`message-bubble p-2 max-w-xs shadow ${msg.senderId === userData?.uid ? 'bg-[#e1f6fb] rounded-l-lg rounded-tr-lg' : 'bg-white rounded-r-lg rounded-tl-lg'}`}>
                                        {msg.text}
                                    </div>
                                </div>
                            ))}
                        </div>
                        <form onSubmit={(e) => { e.preventDefault(); handleSendMessage((e.target as any).message.value); (e.target as any).reset(); }} id="chat-input-container" className="p-2 bg-[#f0f2f5] flex items-center gap-2">
                            <input name="message" id="chat-input" type="text" placeholder="Type a message" className="flex-1 p-2 rounded-full border border-[#e9edef] focus:ring-2 focus:ring-[#34B7F1] outline-none" autoComplete="off" />
                            <button id="chat-send-btn" type="submit" className="w-10 h-10 bg-[#008069] text-white rounded-full flex items-center justify-center flex-shrink-0">
                                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>
                            </button>
                        </form>
                    </div>
                );
            case 'video-call':
                return (
                    <div id="video-call-view" className="call-view absolute inset-0 bg-black text-white flex flex-col">
                        <video id="remote-video" ref={remoteVideoRef} autoPlay playsInline className="w-full h-full object-cover"></video>
                        <video id="local-video" ref={localVideoRef} autoPlay playsInline muted className="absolute bottom-4 right-4 w-1/4 max-w-[120px] rounded-lg shadow-lg border-2 border-white"></video>
                        <div className="call-overlay absolute inset-0 bg-gradient-to-t from-black/70 to-transparent flex flex-col justify-between p-4">
                            <div className="caller-info text-center pt-8">
                                <p className="text-2xl font-bold">{callData?.callerName || currentChatPartner?.displayName}</p>
                                <p className="text-sm">Calling...</p>
                            </div>
                            <div className="call-controls flex justify-center">
                                <button onClick={endCall} className="bg-red-600 rounded-full w-16 h-16 flex items-center justify-center">
                                    <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.68 13.31a16 16 0 0 0 3.41 3.41l3.46-3.46a2 2 0 0 1 2.83 2.83L18 18.5a16 16 0 0 1-18 0 2 2 0 0 1 0-2.83l.5-.5a2 2 0 0 1 2.83 0l3.35 3.35z"></path><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"></path></svg>
                                </button>
                            </div>
                        </div>
                    </div>
                );
            case 'voice-call':
                 return (
                     <div id="voice-call-view" className="call-view absolute inset-0 bg-[#005c97] text-white flex flex-col justify-center items-center">
                        <audio id="remote-audio" ref={remoteAudioRef} autoPlay></audio>
                        <div className="caller-info text-center">
                             <UserAvatar name={callData?.callerName || currentChatPartner?.displayName || 'C'} />
                             <p className="text-2xl font-bold mt-4">{callData?.callerName || currentChatPartner?.displayName}</p>
                             <p className="text-sm">Calling...</p>
                        </div>
                        <div className="call-controls absolute bottom-10 flex justify-center">
                             <button onClick={endCall} className="bg-red-600 rounded-full w-16 h-16 flex items-center justify-center">
                                 <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.68 13.31a16 16 0 0 0 3.41 3.41l3.46-3.46a2 2 0 0 1 2.83 2.83L18 18.5a16 16 0 0 1-18 0 2 2 0 0 1 0-2.83l.5-.5a2 2 0 0 1 2.83 0l3.35 3.35z"></path><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"></path></svg>
                             </button>
                        </div>
                     </div>
                 );
            default:
                return <div>Not Found</div>;
        }
    };

    const renderModal = () => {
        if (!activeModal) return null;
        
        const ModalWrapper: React.FC<{ children: React.ReactNode, title: string }> = ({ children, title }) => (
            <div className="modal absolute inset-0 bg-black/50 flex items-center justify-center z-50">
                <div className="modal-content bg-white rounded-lg shadow-lg p-6 w-11/12 max-w-md">
                    <div className="flex justify-between items-center mb-4">
                        <h2 className="text-xl font-bold">{title}</h2>
                        <button onClick={() => setActiveModal(null)} className="text-gray-500 hover:text-gray-800">&times;</button>
                    </div>
                    {children}
                </div>
            </div>
        );

        switch (activeModal) {
            case 'profile-setup':
                return (
                    <div className="modal absolute inset-0 bg-black/50 flex items-center justify-center z-50">
                        <div className="modal-content bg-white rounded-lg shadow-lg p-6 w-11/12 max-w-md">
                            <h2 className="text-xl font-bold mb-4">Setup Your Profile</h2>
                            <form onSubmit={(e) => { e.preventDefault(); handleSetProfile((e.target as any).displayName.value, (e.target as any).username.value); }}>
                                <input name="displayName" type="text" placeholder="Display Name" className="w-full p-2 border rounded mb-2" required />
                                <input name="username" type="text" placeholder="Username (unique, lowercase)" className="w-full p-2 border rounded mb-4" required pattern="[a-z0-9_]+" title="Lowercase letters, numbers, and underscores only." />
                                 <div className="text-red-500 text-sm h-5 mb-2">{errorMessage}</div>
                                <button type="submit" className="w-full bg-[#008069] text-white p-2 rounded">Save Profile</button>
                            </form>
                        </div>
                    </div>
                );
            case 'add-friend':
                return (
                    <ModalWrapper title="Add Friend">
                        <form onSubmit={e => { e.preventDefault(); handleSendFriendRequest((e.target as any).username.value); }}>
                            <input name="username" type="text" placeholder="Enter friend's username" className="w-full p-2 border rounded mb-4" required />
                            <button type="submit" className="w-full bg-[#008069] text-white p-2 rounded">Send Request</button>
                        </form>
                    </ModalWrapper>
                );
            case 'profile-view':
                return (
                     <ModalWrapper title="Profile & Settings">
                         <div className="text-center">
                             <UserAvatar name={userData?.displayName || 'U'} />
                             <p className="text-lg font-bold mt-2">{userData?.displayName}</p>
                             <p className="text-sm text-gray-500">@{userData?.username}</p>
                             <p className="text-sm text-gray-500">{userData?.email}</p>
                             <button onClick={handleLogout} className="mt-6 bg-red-500 text-white w-full p-2 rounded">Logout</button>
                         </div>
                    </ModalWrapper>
                )
            case 'incoming-call':
                return (
                    <div className="modal absolute inset-0 bg-black/70 flex flex-col items-center justify-around z-50 text-white">
                        <div className="text-center">
                             <p className="text-2xl font-bold">{incomingCall?.callerName}</p>
                             <p className="text-sm">{incomingCall?.isVideo ? 'Incoming Video Call' : 'Incoming Voice Call'}</p>
                        </div>
                        <div className="flex gap-8">
                             <button onClick={rejectCall} className="bg-red-600 rounded-full w-16 h-16 flex items-center justify-center">
                                 <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.68 13.31a16 16 0 0 0 3.41 3.41l3.46-3.46a2 2 0 0 1 2.83 2.83L18 18.5a16 16 0 0 1-18 0 2 2 0 0 1 0-2.83l.5-.5a2 2 0 0 1 2.83 0l3.35 3.35z"></path><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"></path></svg>
                             </button>
                              <button onClick={answerCall} className="bg-green-500 rounded-full w-16 h-16 flex items-center justify-center">
                                  <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>
                              </button>
                        </div>
                    </div>
                );
            default:
                return null;
        }
    };

    return (
        <div id="app-container" className="relative w-full max-w-[450px] h-screen max-h-[950px] mx-auto bg-[#f0f2f5] shadow-2xl rounded-lg overflow-hidden flex flex-col">
            {renderContent()}
            {renderModal()}
        </div>
    );
};

export default App;