const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');

const app = express();

const ALLOWED_ORIGINS = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',')
  : ['*'];

app.use(cors({
  origin: ALLOWED_ORIGINS,
  methods: ['GET', 'POST'],
}));
app.use(express.json());
app.use(express.static('.'));

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: ALLOWED_ORIGINS,
    methods: ['GET', 'POST'],
  },
  pingTimeout: 60000,
});

// 健康检查（Glitch 用这个来判断项目是否存活）
app.get('/health', (req, res) => {
  res.json({ status: 'ok', rooms: rooms.size, users: users.size, time: new Date().toISOString() });
});

// 首页
app.get('/', (req, res) => {
  res.json({ name: '语音聊天服务器', status: 'running', version: '1.0.0' });
});

// 内存存储
const rooms = new Map();
const users = new Map();

// 自唤醒定时器 — 防止 Glitch 休眠
setInterval(() => {
  if (rooms.size === 0 && users.size === 0) {
    // 房间空了但服务器还活着
  }
}, 60000);

// 创建房间
app.post('/api/rooms', (req, res) => {
  const { name, createdBy } = req.body;
  const roomId = uuidv4().slice(0, 8);
  const room = {
    id: roomId,
    name: name || '语音房间',
    createdBy: createdBy || '匿名用户',
    members: [],
    createdAt: Date.now()
  };
  rooms.set(roomId, room);
  res.json({ success: true, room });
});

// 获取房间列表
app.get('/api/rooms', (req, res) => {
  const list = Array.from(rooms.values()).map(r => ({
    id: r.id,
    name: r.name,
    createdBy: r.createdBy,
    memberCount: r.members.length,
    createdAt: r.createdAt
  }));
  res.json({ success: true, rooms: list });
});

// Socket.io 信令服务
io.on('connection', (socket) => {
  console.log('用户连接:', socket.id);

  socket.on('join-room', ({ roomId, userName }) => {
    const room = rooms.get(roomId);
    if (!room) {
      socket.emit('error', { message: '房间不存在' });
      return;
    }

    const user = { id: socket.id, userName: userName || '匿名用户' };
    room.members.push(user);
    users.set(socket.id, { ...user, roomId });

    socket.join(roomId);
    socket.emit('room-users', room.members);
    socket.to(roomId).emit('user-joined', user);
    console.log(userName + ' 加入房间 ' + roomId);
  });

  socket.on('offer', ({ to, offer }) => {
    io.to(to).emit('offer', { from: socket.id, offer });
  });

  socket.on('answer', ({ to, answer }) => {
    io.to(to).emit('answer', { from: socket.id, answer });
  });

  socket.on('ice-candidate', ({ to, candidate }) => {
    io.to(to).emit('ice-candidate', { from: socket.id, candidate });
  });

  socket.on('send-message', ({ roomId, message }) => {
    const user = users.get(socket.id);
    io.to(roomId).emit('new-message', {
      userId: socket.id,
      userName: user?.userName || '匿名',
      message,
      time: Date.now()
    });
  });

  socket.on('disconnect', () => {
    const user = users.get(socket.id);
    if (user) {
      const room = rooms.get(user.roomId);
      if (room) {
        room.members = room.members.filter(m => m.id !== socket.id);
        socket.to(user.roomId).emit('user-left', { id: socket.id });
        io.to(user.roomId).emit('room-users', room.members);
        if (room.members.length === 0) {
          rooms.delete(user.roomId);
        }
      }
      users.delete(socket.id);
    }
    console.log('用户断开:', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log('服务器启动: ' + PORT);
});
