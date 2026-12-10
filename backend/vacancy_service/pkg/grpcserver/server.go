// Package grpcserver manages the gRPC listener and server lifecycle.
package grpcserver

import (
	"context"
	"fmt"
	"net"

	"google.golang.org/grpc"
)

type Server struct {
	Server   *grpc.Server
	listener net.Listener
}

func New(port string, options ...grpc.ServerOption) (*Server, error) {
	listener, err := net.Listen("tcp", net.JoinHostPort("", port))
	if err != nil {
		return nil, fmt.Errorf("listen gRPC on port %s: %w", port, err)
	}
	return &Server{Server: grpc.NewServer(options...), listener: listener}, nil
}

func (s *Server) Address() string {
	return s.listener.Addr().String()
}

func (s *Server) Serve() error {
	return s.Server.Serve(s.listener)
}

func (s *Server) Shutdown(ctx context.Context) error {
	stopped := make(chan struct{})
	go func() {
		s.Server.GracefulStop()
		close(stopped)
	}()

	select {
	case <-stopped:
		return nil
	case <-ctx.Done():
		s.Server.Stop()
		<-stopped
		return fmt.Errorf("shutdown gRPC server: %w", ctx.Err())
	}
}
